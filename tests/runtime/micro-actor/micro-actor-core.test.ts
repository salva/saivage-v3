import { describe, expect, it, jest } from '@jest/globals';
import {
  BaseActor,
  InternalActorError,
} from '../../../src/runtime/micro-actor/index.js';
import type {
  ActorLifecycleContext,
  ActorTransitionContext,
} from '../../../src/runtime/micro-actor/index.js';
import { compiledActorState, compiledActorTable, compiledActorTransition } from '../../helpers/compiled-actor-table.js';

type TaskCallbacks<Result> = Readonly<{
  onDone(result: Result): void;
  onFailed(error: Error): void;
}>;

class TestActor extends BaseActor {
  readonly #entered: (context: ActorLifecycleContext) => void;
  readonly #transitioned: (context: ActorTransitionContext) => void;
  readonly #fatalTaskError: (error: unknown) => void;
  readonly #mainFailed: (error: unknown) => void;

  constructor(
    table: ReturnType<typeof compiledActorTable>,
    hooks: Readonly<{
      entered?(context: ActorLifecycleContext): void;
      transitioned?(context: ActorTransitionContext): void;
      fatalTaskError?(error: unknown): void;
      mainFailed?(error: unknown): void;
    }> = {},
  ) {
    super(table.initial, table.states);
    this.#entered = hooks.entered ?? (() => undefined);
    this.#transitioned = hooks.transitioned ?? (() => undefined);
    this.#fatalTaskError = hooks.fatalTaskError ?? (() => undefined);
    this.#mainFailed = hooks.mainFailed ?? (() => undefined);
  }

  event(name: string): void { this.sendEvent(name); }
  parkedEvent(name: string): void { this.parkedSendEvent(name); }
  task<Result>(run: () => Promise<Result>, callbacks: TaskCallbacks<Result>): void { this.runTask(run, callbacks); }
  settlement(): Promise<void> { return this.awaitLifecycleSettlement(); }

  protected onStateEntered(context: ActorLifecycleContext): void { this.#entered(context); }
  protected onTransition(context: ActorTransitionContext): void { this.#transitioned(context); }
  protected onFatalTaskError(error: unknown): void { this.#fatalTaskError(error); }
  protected onActorMainFailure(error: unknown): void { this.#mainFailed(error); }
}

const unexpectedFailure = (error: Error): never => { throw error; };

describe('configured actor lifecycle', () => {
  it('1. starts at the explicit initial state with the exact frozen sequence-free context', () => {
    const contexts: ActorLifecycleContext[] = [];
    const actor = new TestActor(
      compiledActorTable('ready', { ready: compiledActorState({ terminal: true }) }),
      { entered: (context) => contexts.push(context) },
    );
    expect(() => actor.state()).toThrow(InternalActorError);
    actor.start();
    expect(actor.state()).toBe('ready');
    expect(contexts).toEqual([{ source: null, event: null, target: 'ready' }]);
    expect(Object.isFrozen(contexts[0])).toBe(true);
  });

  it('2. invokes no hook during construction and no transition hook on start', () => {
    const entered = jest.fn<(context: ActorLifecycleContext) => void>();
    const transitioned = jest.fn<(context: ActorTransitionContext) => void>();
    const actor = new TestActor(
      compiledActorTable('ready', { ready: compiledActorState({ terminal: true }) }),
      { entered, transitioned },
    );
    expect(entered).not.toHaveBeenCalled();
    expect(transitioned).not.toHaveBeenCalled();
    actor.start();
    expect(entered).toHaveBeenCalledTimes(1);
    expect(transitioned).not.toHaveBeenCalled();
  });

  it('3. propagates start-entry failure synchronously after assigning state', () => {
    const fatalTaskError = jest.fn<(error: unknown) => void>();
    const failure = new Error('start failed');
    const actor = new TestActor(
      compiledActorTable('ready', { ready: compiledActorState({ terminal: true }) }),
      { entered: () => { throw failure; }, fatalTaskError },
    );
    expect(() => actor.start()).toThrow('start failed');
    expect(actor.state()).toBe('ready');
    expect(fatalTaskError).toHaveBeenCalledTimes(1);
    expect(fatalTaskError).toHaveBeenCalledWith(failure);
    expect(() => actor.start()).toThrow(InternalActorError);
  });

  it('4. rejects repeated start from terminal and parked states', async () => {
    const terminal = new TestActor(compiledActorTable('done', { done: compiledActorState({ terminal: true }) }));
    terminal.start();
    expect(() => terminal.start()).toThrow(InternalActorError);

    const parked = new TestActor(compiledActorTable('ready', { ready: compiledActorState({ parked: true }) }));
    parked.start();
    expect(() => parked.start()).toThrow(InternalActorError);
  });

  it('5. assigns a parked transition target before transition then entry with one exact frozen context', async () => {
    const log: string[] = [];
    const contexts: ActorLifecycleContext[] = [];
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('ready', { ready: compiledActorState({ parked: true, on: { go: compiledActorTransition('done') } }), done: compiledActorState({ terminal: true }) }),
      {
        transitioned: (context) => { log.push(`transition:${actor.state()}`); contexts.push(context); },
        entered: (context) => { if (context.source !== null) { log.push(`entry:${actor.state()}`); contexts.push(context); } },
      },
    );
    actor.start();
    actor.parkedEvent('go');
    await actor.settlement();
    expect(log).toEqual(['transition:done', 'entry:done']);
    expect(contexts).toHaveLength(2);
    expect(contexts[0]).toBe(contexts[1]);
    expect(contexts[0]).toStrictEqual({ source: 'ready', event: 'go', target: 'done' });
    expect(Object.isFrozen(contexts[0])).toBe(true);
  });

  it('6. invokes transition then entry once for a parked same-state edge', async () => {
    const calls: string[] = [];
    const actor = new TestActor(
      compiledActorTable('ready', { ready: compiledActorState({ parked: true, on: { stay: compiledActorTransition('ready') } }) }),
      { transitioned: () => calls.push('transition'), entered: ({ source }) => { if (source !== null) calls.push('entry'); } },
    );
    actor.start();
    actor.parkedEvent('stay');
    await actor.settlement();
    expect(calls).toEqual(['transition', 'entry']);
  });

  it('7. clears a completed task before success callback and settles only after transition and entry hooks', async () => {
    const log: string[] = [];
    let settlement!: Promise<void>;
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('running', { running: compiledActorState({ on: { done: compiledActorTransition('terminal') } }), terminal: compiledActorState({ terminal: true }) }),
      {
        entered: ({ target }) => {
          log.push(`entry:${target}`);
          if (target === 'running') actor.task(() => Promise.resolve('ok'), {
            onDone: () => {
              log.push('callback');
              expect(() => actor.task(() => new Promise(() => {}), { onDone: () => undefined, onFailed: unexpectedFailure })).not.toThrow();
              actor.event('done');
              settlement = actor.settlement().then(() => { log.push('settled'); });
            },
            onFailed: unexpectedFailure,
          });
        },
        transitioned: () => log.push('transition'),
      },
    );
    actor.start();
    await eventually(() => expect(settlement).toBeDefined());
    await settlement;
    expect(log).toEqual(['entry:running', 'callback', 'transition', 'entry:terminal', 'settled']);
  });

  it('8. clears a rejected task before its failure callback and explicit event', async () => {
    const failure = new Error('failed');
    const fatalTaskError = jest.fn<(error: unknown) => void>();
    const log: string[] = [];
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('running', { running: compiledActorState({ on: { failed: compiledActorTransition('terminal') } }), terminal: compiledActorState({ terminal: true }) }),
      {
        entered: ({ target }) => {
          log.push(`entry:${target}`);
          if (target === 'running') actor.task(() => Promise.reject(failure), {
            onDone: () => { throw new Error('unexpected success'); },
            onFailed: (error) => {
              expect(error).toBe(failure);
              expect(() => actor.task(() => new Promise(() => {}), { onDone: () => undefined, onFailed: unexpectedFailure })).not.toThrow();
              log.push('failure');
              actor.event('failed');
            },
          });
        },
        transitioned: () => log.push('transition'),
        fatalTaskError,
      },
    );
    actor.start();
    await eventually(() => expect(actor.state()).toBe('terminal'));
    expect(log).toEqual(['entry:running', 'failure', 'transition', 'entry:terminal']);
    expect(fatalTaskError).not.toHaveBeenCalled();
  });

  it('9. reenters the same node after task completion with one shared context and one new task', async () => {
    const log: string[] = [];
    const contexts: ActorTransitionContext[] = [];
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('node', { node: compiledActorState({ on: { again: compiledActorTransition('node') } }) }),
      {
        transitioned: (context) => { log.push('transition'); contexts.push(context); },
        entered: (context) => {
          log.push(`entry:${context.target}`);
          if (context.source === null) {
            actor.task(() => Promise.resolve(), {
              onDone: () => { log.push('callback'); actor.event('again'); },
              onFailed: unexpectedFailure,
            });
            return;
          }
          contexts.push(context);
          actor.task(() => {
            log.push('successor');
            return new Promise(() => {});
          }, { onDone: () => undefined, onFailed: unexpectedFailure });
        },
      },
    );
    actor.start();
    await eventually(() => expect(log).toContain('successor'));
    expect(log).toEqual(['entry:node', 'callback', 'transition', 'entry:node', 'successor']);
    expect(contexts[0]).toBe(contexts[1]);
    expect(contexts[0]).toStrictEqual({ source: 'node', event: 'again', target: 'node' });
    expect(Object.isFrozen(contexts[0])).toBe(true);
  });

  it.each(['transition', 'entry'] as const)('10. terminally rejects current and future lifecycle settlement when the %s hook fails', async (phase) => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const calls: string[] = [];
      const failure = new Error(`${phase} failed`);
      const mainFailed = jest.fn<(error: unknown) => void>();
      let actor!: TestActor;
      actor = new TestActor(
        compiledActorTable('ready', { ready: compiledActorState({ parked: true, on: { go: compiledActorTransition('ready') } }) }),
        {
          transitioned: () => { calls.push('transition'); if (phase === 'transition') throw failure; },
          entered: ({ source }) => { if (source !== null) { calls.push('entry'); if (phase === 'entry') throw failure; } },
          mainFailed,
        },
      );
      actor.start();
      actor.parkedEvent('go');
      const current = actor.settlement();
      await expect(current).rejects.toBe(failure);
      await expect(actor.settlement()).rejects.toBe(failure);
      actor.parkedEvent('go');
      await expect(actor.settlement()).rejects.toBe(failure);
      await new Promise((resolve) => setImmediate(resolve));
      expect(mainFailed).toHaveBeenCalledTimes(1);
      expect(mainFailed).toHaveBeenCalledWith(failure);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith('BaseActor main loop failed', failure);
      expect(actor.state()).toBe('ready');
      expect(calls).toEqual(phase === 'transition' ? ['transition'] : ['transition', 'entry']);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('11. terminally reports task-result callback and framework-loop failures exactly once', async () => {
    for (const phase of ['task-result', 'framework-loop'] as const) {
      const primary = new Error(`${phase} failed`);
      const hook = jest.fn<(error: unknown) => void>();
      const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      let actor!: TestActor;
      actor = new TestActor(
        compiledActorTable('running', { running: compiledActorState() }),
        phase === 'task-result'
          ? { entered: () => actor.task(() => Promise.resolve(), { onDone: () => { throw primary; }, onFailed: unexpectedFailure }), mainFailed: hook }
          : { mainFailed: hook },
      );
      actor.start();
      await eventually(() => expect(hook).toHaveBeenCalledTimes(1));
      expect(hook).toHaveBeenCalledWith(phase === 'task-result' ? primary : expect.any(InternalActorError));
      const caught = hook.mock.calls[0]![0];
      await expect(actor.settlement()).rejects.toBe(caught);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith('BaseActor main loop failed', caught);
      log.mockRestore();
    }
  });

  it('12. logs a secondary hook failure without replacing or retrying the primary failure', async () => {
    const primary = new Error('primary');
    const secondary = new Error('secondary');
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const hook = jest.fn<(error: unknown) => void>(() => { throw secondary; });
    const actor = new TestActor(
      compiledActorTable('ready', { ready: compiledActorState({ parked: true, on: { go: compiledActorTransition('done') } }), done: compiledActorState({ terminal: true }) }),
      { transitioned: () => { throw primary; }, mainFailed: hook },
    );
    actor.start(); actor.parkedEvent('go');
    await expect(actor.settlement()).rejects.toBe(primary);
    await expect(actor.settlement()).rejects.toBe(primary);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(log.mock.calls).toEqual([
      ['BaseActor main loop failed', primary],
      ['BaseActor main-loop failure hook failed', secondary],
    ]);
    log.mockRestore();
  });

  it('13. fails once through actor-main when a non-terminal state has no transition for an event', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const fatalTaskError = jest.fn<(error: unknown) => void>();
    const mainFailed = jest.fn<(error: unknown) => void>();
    let callbackCalls = 0;
    let currentSettlement!: Promise<void>;
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('running', { running: compiledActorState() }),
      {
        entered: () => actor.task(() => Promise.resolve(), {
          onDone: () => {
            callbackCalls += 1;
            actor.event('unhandled');
            currentSettlement = actor.settlement();
            void currentSettlement.catch(() => undefined);
          },
          onFailed: unexpectedFailure,
        }),
        fatalTaskError,
        mainFailed,
      },
    );

    actor.start();
    await eventually(() => expect(currentSettlement).toBeDefined());
    const expected = new InternalActorError('Actor event "unhandled" has no transition from non-terminal state "running"');
    await expect(currentSettlement).rejects.toEqual(expected);
    await eventually(() => expect(mainFailed).toHaveBeenCalledTimes(1));
    const failure = mainFailed.mock.calls[0]![0];
    expect(failure).toEqual(expected);
    expect(fatalTaskError).toHaveBeenCalledTimes(1);
    expect(fatalTaskError).toHaveBeenCalledWith(failure);
    await expect(actor.settlement()).rejects.toBe(failure);

    actor.event('unhandled-again');
    await expect(actor.settlement()).rejects.toBe(failure);
    await new Promise((resolve) => setImmediate(resolve));
    expect(callbackCalls).toBe(1);
    expect(mainFailed).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.filter(([message, error]) => message === 'BaseActor main loop failed' && error === failure)).toHaveLength(1);
    expect(actor.state()).toBe('running');
    log.mockRestore();
  });

  it('14. preserves terminal completion when terminal entry queues an event with no transition', async () => {
    const mainFailed = jest.fn<(error: unknown) => void>();
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('ready', {
        ready: compiledActorState({ parked: true, on: { finish: compiledActorTransition('done') } }),
        done: compiledActorState({ terminal: true }),
      }),
      {
        entered: ({ target, source }) => { if (target === 'done' && source !== null) actor.event('after-terminal'); },
        mainFailed,
      },
    );

    actor.start();
    actor.parkedEvent('finish');
    await actor.settlement();
    await actor.settlement();
    expect(actor.state()).toBe('done');
    expect(mainFailed).not.toHaveBeenCalled();
  });

  it('15. chains configured execution because each next node entry sees a null task slot', async () => {
    const entries: string[] = [];
    let actor!: TestActor;
    actor = new TestActor(
      compiledActorTable('a', { a: compiledActorState({ on: { next: compiledActorTransition('b') } }), b: compiledActorState({ on: { next: compiledActorTransition('done') } }), done: compiledActorState({ terminal: true }) }),
      {
        entered: ({ target }) => {
          entries.push(target);
          if (target !== 'done') actor.task(() => Promise.resolve(), { onDone: () => actor.event('next'), onFailed: unexpectedFailure });
        },
      },
    );
    actor.start();
    await eventually(() => expect(actor.state()).toBe('done'));
    expect(entries).toEqual(['a', 'b', 'done']);
  });
});

async function eventually(assertion: () => void): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < 40; i++) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  throw lastError;
}
