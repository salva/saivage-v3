export type CompiledActorTransition = {
  readonly targetStateId: string;
};

export type CompiledActorState<
  Transition extends CompiledActorTransition = CompiledActorTransition,
> = {
  readonly on: ReadonlyMap<string, Transition>;
  readonly isTerminal: boolean;
  readonly isParked: boolean;
};

export type ActorStartContext = Readonly<{
  source: null;
  event: null;
  target: string;
}>;

export type ActorTransitionContext = Readonly<{
  source: string;
  event: string;
  target: string;
}>;

export type ActorLifecycleContext = ActorStartContext | ActorTransitionContext;
