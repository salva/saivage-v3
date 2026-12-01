import type { AgentName, ConversationSessionId } from '../../schemas/index.js';
import type { ProviderWait } from '../../contracts/index.js';

export interface ToolInvocationIdentity {
  readonly sessionId: ConversationSessionId;
  readonly sourceInputId: string;
  readonly toolCallId: string;
  readonly toolName: string;
}

export interface ExternalAndProcessWaits {
  waitExternal<T>(promise: Promise<T>): Promise<T>;
  waitProcess<T>(processId: string, promise: Promise<T>): Promise<T>;
}

export interface ChildInvocationReservation {
  readonly identity: ToolInvocationIdentity;
  reserveChild(childCardId: string): import('./child-invocation-wait.js').ChildInvocationLease;
}

export interface StructuralChildRelationship extends ToolInvocationIdentity {
  readonly childCardId: string;
}

export type ExactWaitBarrier =
  | ({ readonly kind: 'external' } & ToolInvocationIdentity)
  | ({ readonly kind: 'process'; readonly processId: string } & ToolInvocationIdentity)
  | { readonly kind: 'child'; readonly relationship: StructuralChildRelationship };

export type ExecutingLlmActivity =
  | { readonly mode: 'active'; readonly barrier: null }
  | { readonly mode: 'waiting'; readonly barrier: ExactWaitBarrier };

export type CompactionProgress = Readonly<{
  strategy: 'preventive' | 'authoritative_context_recovery' | 'local_exact_admission';
  startedAt: string;
  foldsDone: number;
  foldInFlight: boolean;
}>;

export interface ExecutingLlmSnapshot {
  readonly sessionId: ConversationSessionId;
  readonly agentId: string;
  readonly agentName: AgentName;
  readonly cardId: string | null;
  readonly activity: ExecutingLlmActivity;
  readonly compaction: CompactionProgress | null;
  readonly providerWait: ProviderWait | null;
}

export interface LlmToolInvocationContext extends ToolInvocationIdentity {
  readonly kind: 'llm';
  readonly waits: ExternalAndProcessWaits;
  readonly childInvocation: ChildInvocationReservation;
}
