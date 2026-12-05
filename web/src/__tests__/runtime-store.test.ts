import { setActivePinia, createPinia, storeToRefs } from 'pinia';
import { isReadonly } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRuntimeStore } from '../stores/runtime';
import {
  getRuntimeState,
  getRuntimeStatus,
  OperatorApiError,
  restartServer as restartServerRequest,
} from '../api/client';
import { flushPromises } from '@vue/test-utils';

const serverAvailability = {
  generatedAt: '2026-08-14T00:00:00.000Z',
  components: {
    api: { state: 'available' as const, source: 'health-check' as const, checkedAt: '2026-08-14T00:00:00.000Z' },
    runtime: { state: 'degraded' as const, source: 'runtime-application' as const, checkedAt: '2026-08-14T00:00:00.000Z', diagnostic: { code: 'runtime-status-read-failed', summary: 'Runtime status read failed.' } },
    mcp: { state: 'idle' as const, source: 'mcp-manager' as const, checkedAt: '2026-08-14T00:00:00.000Z' },
  },
};
const oversight={agent_name:'oversight',session_id:'agent:oversight:global',enabled:true,eligible:false,eligibility_reason:'stopped' as const,state:'unavailable' as const,remaining_wait_ms:null,last_attempt:null,last_successful_at:null,service_epoch:'2026-08-14T00:00:00.000Z'};
const stoppedStatus = { runtime: 'stopped' as const, currentCardId: null, started_at: '2026-08-14T00:00:00.000Z', restart_server_available: false, pid: 123, actorRuntime: { pauseMode: 'idle' as const, cards: [] },oversight, serverAvailability };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
}

vi.mock('../api/auth', () => ({ getAuthToken: vi.fn(() => 'token') }));
vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  getRuntimeState: vi.fn(async () => ({
    projectId: 'fixture-project',
    runtime: null,
    serverAvailability,
  })),
  getRuntimeStatus: vi.fn(async () => stoppedStatus),
  restartServer: vi.fn(async () => ({ status: 'restart_scheduled' })),
}));
describe('runtime store S06 read-only projection', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.mocked(restartServerRequest).mockClear();
    vi.mocked(getRuntimeState).mockResolvedValue({ projectId: 'fixture-project', runtime: null, serverAvailability });
    vi.mocked(getRuntimeStatus).mockResolvedValue(stoppedStatus);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('does not expose removed runtime mutation actions', () => {
    const store = useRuntimeStore();

    expect(store).not.toHaveProperty('startProject');
    expect(store).not.toHaveProperty('pauseRuntime');
    expect(store).not.toHaveProperty('resumeRuntime');
    expect(store).not.toHaveProperty('freezeRuntime');
    expect(store).not.toHaveProperty('resumeRuntimeFromFreeze');
    expect(store).not.toHaveProperty('pause');
    expect(store).not.toHaveProperty('resume');
    expect(store).not.toHaveProperty('pauseActionDisabledReason');
    expect(store).not.toHaveProperty('lastActionableError');
    expect(store).not.toHaveProperty('stopProject');
    expect(store).toHaveProperty('restartServer');
  });

  it('keeps read-only runtime projections and fetch actions', async () => {
    const store = useRuntimeStore();

    expect(store.statusSnapshot).toBeNull();
    expect(store.status).toBeNull();
    expect(store.statusLabel).toBe('unknown');
    expect(store.runtimeModeLabel).toBe('Unknown');
    expect(store.loaded).toBe(false);
    expect(store.restartServerAvailable).toBe(false);
    expect(store.oversight).toBeNull();
    expect(typeof store.fetchState).toBe('function');
    expect(typeof store.refetch).toBe('function');

    await expect(store.fetchState()).resolves.toBeUndefined();
    expect(store.loaded).toBe(true);
    expect(store.status).toBe('stopped');
    expect(store.statusLabel).toBe('stopped');
    expect(store.runtimeModeLabel).toBe('Stopped');
    expect(store.lifecycleGuidance?.description).toContain('Last observed lifecycle: Stopped.');
    expect(store.availabilityDetail).toBe('Runtime status read failed.');
    expect(store).not.toHaveProperty('runtimeDetail');
    expect(store.oversight).toEqual(oversight);
    expect(store.lastFetchedAt).not.toBeNull();
    expect(store).not.toHaveProperty('cardIndex');
  });

  it('preserves the accepted runtime.status current-card and actor-card projection', async () => {
    const runningStatus = {
      ...stoppedStatus,
      runtime: 'running' as const,
      currentCardId: 'card-a-b',
      serverAvailability: {
        ...serverAvailability,
        components: {
          ...serverAvailability.components,
          runtime: {
            state: 'available' as const,
            source: 'runtime-application' as const,
            checkedAt: serverAvailability.generatedAt,
          },
        },
      },
      actorRuntime: {
        pauseMode: 'running' as const,
        cards: [
          {
            cardId: 'card-a',
            actorState: 'running' as const,
            processState: { cardType: 'goal', stateId: 'await', kind: 'node' as const, nodeId: 'await', executionOrdinal: 3 },
          },
          {
            cardId: 'card-a-b',
            actorState: 'running' as const,
            processState: { cardType: 'code', stateId: 'execute', kind: 'node' as const, nodeId: 'execute', executionOrdinal: 12 },
          },
        ],
      },
    };
    vi.mocked(getRuntimeStatus).mockResolvedValueOnce(runningStatus);
    const store = useRuntimeStore();

    await store.fetchState();

    expect(store.statusSnapshot).toEqual(runningStatus);
    expect(store.status).toBe('running');
    expect(store.statusLabel).toBe('running');
    expect(store.runtimeModeLabel).toBe('Running');
    expect(store.currentCardId).toBe('card-a-b');
    expect(store.actorCards).toEqual(runningStatus.actorRuntime.cards);
    // /api/state says no live runtime; runtime.status still owns lifecycle help.
    expect(store.runtime).toBeNull();
    expect(store.availabilityDetail).toBe('Runtime status read failed.');
    expect(store.lifecycleGuidance?.description).toContain('Running. Ordinary Analyst record edits are unavailable.');
    expect(store.cardWorkflowPosition('card-a-b')).toEqual(runningStatus.actorRuntime.cards[1]!.processState);
    expect(store.cardWorkflowPosition('card-zzz')).toBe(null);
  });

  it('classifies a request after accepted null as a retained-state refresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T12:00:00Z'));
    const store = useRuntimeStore();
    const refs = storeToRefs(store);
    await store.fetchState();
    const completedAt = store.lastFetchedAt;
    expect(completedAt).toBe('2026-09-24T12:00:00.000Z');
    const acceptedStatus = store.statusSnapshot;
    const refresh = deferred<Awaited<ReturnType<typeof getRuntimeState>>>();
    vi.mocked(getRuntimeState).mockReturnValueOnce(refresh.promise);
    vi.mocked(getRuntimeStatus).mockResolvedValueOnce({
      ...stoppedStatus,
      runtime: 'paused',
      currentCardId: 'card-a',
      restart_server_available: true,
      actorRuntime: { pauseMode: 'paused', cards: [] },
      oversight: { ...oversight, eligibility_reason: 'paused' },
    });

    const request = store.fetchState();
    await flushPromises();
    expect(store.loading).toBe(false);
    expect(store.refreshing).toBe(true);
    expect(store.lastKnownStatusAt).toBeNull();
    expect(store.statusSnapshot).toBe(acceptedStatus);
    expect(refs.restartServerAvailable.value).toBe(false);
    expect(refs.oversight.value).toEqual(oversight);
    refresh.reject(new Error('refresh failed'));
    await expect(request).rejects.toThrow('refresh failed');
    expect(store.refreshing).toBe(false);
    expect(store.loaded).toBe(true);
    expect(store.runtime).toBeNull();
    expect(store.error).toBeNull();
    expect(store.refreshError).toBe('Failed to fetch runtime state');
    expect(store.statusSnapshot).toBe(acceptedStatus);
    expect(refs.restartServerAvailable.value).toBe(false);
    expect(refs.oversight.value).toEqual(oversight);
    expect(store.lastFetchedAt).toBe(completedAt);
    expect(store.lastKnownStatusAt).toBe(completedAt);
    expect(store.lifecycleGuidance?.description).toContain('Last observed lifecycle: Stopped.');

    vi.setSystemTime(new Date('2026-09-24T12:05:00Z'));
    const state = deferred<Awaited<ReturnType<typeof getRuntimeState>>>();
    const status = deferred<Awaited<ReturnType<typeof getRuntimeStatus>>>();
    vi.mocked(getRuntimeState).mockReturnValueOnce(state.promise);
    vi.mocked(getRuntimeStatus).mockReturnValueOnce(status.promise);
    const retry = store.fetchState();
    state.resolve({ projectId: 'new-project', runtime: null, serverAvailability });
    await flushPromises();
    expect(store.refreshing).toBe(true);
    expect(store.projectId).toBe('fixture-project');
    expect(refs.status.value).toBe('stopped');
    expect(store.statusSnapshot).toBe(acceptedStatus);
    expect(store.currentCardId).toBeNull();
    expect(store.lastFetchedAt).toBe(completedAt);
    expect(store.lastKnownStatusAt).toBe(completedAt);
    expect(refs.restartServerAvailable.value).toBe(false);
    expect(refs.oversight.value).toEqual(oversight);

    vi.setSystemTime(new Date('2026-09-24T12:07:00Z'));
    const nextOversight = {
      ...oversight,
      service_epoch: '2026-09-14T00:00:00.000Z',
      eligible: true,
      eligibility_reason: null,
      state: 'waiting' as const,
      remaining_wait_ms: 7_200_000,
      last_attempt: { outcome: 'succeeded' as const, settled_at: '2026-09-24T11:00:00.000Z' },
      last_successful_at: '2026-09-24T11:00:00.000Z',
    };
    status.resolve({
      ...stoppedStatus,
      runtime: 'running',
      currentCardId: 'card-b',
      restart_server_available: true,
      actorRuntime: { pauseMode: 'running', cards: [] },
      oversight: nextOversight,
    });
    await retry;
    expect(refs.status.value).toBe('running');
    expect(store.currentCardId).toBe('card-b');
    expect(store.projectId).toBe('new-project');
    expect(store.lastFetchedAt).toBe('2026-09-24T12:07:00.000Z');
    expect(store.lastKnownStatusAt).toBeNull();
    expect(store.refreshError).toBeNull();
    expect(refs.restartServerAvailable.value).toBe(true);
    expect(refs.oversight.value).toEqual(nextOversight);
    expect(isReadonly(store.statusSnapshot)).toBe(true);
    expect(isReadonly(store.oversight)).toBe(true);
    expect(isReadonly(store.oversight?.last_attempt)).toBe(true);
  });

  it.each([
    ['runtime.getState', 'ordinary'],
    ['runtime.getState', 'denial'],
    ['runtime.status', 'ordinary'],
    ['runtime.status', 'denial'],
  ] as const)('reports a first %s pair failure (%s first) without waiting for its sibling', async (deniedOperation, first) => {
    const store = useRuntimeStore();
    await store.fetchState();
    const completedAt = store.lastFetchedAt;
    const state = deferred<never>();
    const status = deferred<never>();
    vi.mocked(getRuntimeState).mockReturnValueOnce(state.promise);
    vi.mocked(getRuntimeStatus).mockReturnValueOnce(status.promise);
    const denial = new OperatorApiError(deniedOperation, 401, { error: 'Unauthorized', statusCode: 401 });
    const ordinary = deniedOperation === 'runtime.getState'
      ? new OperatorApiError('runtime.status', 500, { error: 'InternalServerError', message: 'Internal server error' })
      : new Error('network failure');
    const [deniedLeg, ordinaryLeg] = deniedOperation === 'runtime.getState' ? [state, status] : [status, state];

    const request = store.fetchState();
    if (first === 'denial') deniedLeg.reject(denial); else ordinaryLeg.reject(ordinary);
    await expect(request).rejects.toBe(first === 'denial' ? denial : ordinary);
    const firstReport = first === 'denial' ? denial.message : ordinary instanceof OperatorApiError ? ordinary.message : 'Failed to fetch runtime state';
    expect(store.refreshError).toBe(firstReport);
    expect(store.refreshing).toBe(false);
    expect(store.unauthorized).toBe(first === 'denial');
    expect(store.lastKnownStatusAt).toBe(first === 'denial' ? null : completedAt);
    if (first === 'denial') ordinaryLeg.reject(ordinary); else deniedLeg.reject(denial);
    await flushPromises();
    expect(store.unauthorized).toBe(true);
    expect(store.lastKnownStatusAt).toBeNull();
    expect(store.refreshError).toBe(firstReport);
    expect(store.lastFetchedAt).toBe(completedAt);
    expect(store.projectId).toBe('fixture-project');
  });

  it.each(['denial', 'abort'] as const)('fences late %s after superseding a failed pair with a pending sibling', async (late) => {
    const store = useRuntimeStore();
    const obsoleteStatus = deferred<never>();
    const winningStatus = deferred<Awaited<ReturnType<typeof getRuntimeStatus>>>();
    const obsoleteSignal = vi.fn();
    vi.mocked(getRuntimeState).mockRejectedValueOnce(new Error('initial read failed'));
    vi.mocked(getRuntimeStatus).mockImplementationOnce((signal) => {
      obsoleteSignal(signal);
      return obsoleteStatus.promise;
    }).mockReturnValueOnce(winningStatus.promise);
    await expect(store.fetchState()).rejects.toThrow('initial read failed');

    const winning = store.fetchState();
    expect(obsoleteSignal.mock.calls[0]![0].aborted).toBe(true);
    obsoleteStatus.reject(late === 'denial'
      ? new OperatorApiError('runtime.status', 401, { error: 'Unauthorized', statusCode: 401 })
      : new DOMException('Aborted', 'AbortError'));
    await flushPromises();
    expect(store.loading).toBe(true);
    expect(store.unauthorized).toBe(false);
    expect(store.lastFetchedAt).toBeNull();
    winningStatus.resolve({ ...stoppedStatus, currentCardId: 'card-b' });
    await winning;
    expect(store.loading).toBe(false);
    expect(store.unauthorized).toBe(false);
    expect(store.currentCardId).toBe('card-b');
  });

  it('does not allow a superseded response to replace the current epoch', async () => {
    const store = useRuntimeStore();
    const obsolete = deferred<Awaited<ReturnType<typeof getRuntimeState>>>();
    vi.mocked(getRuntimeState)
      .mockReturnValueOnce(obsolete.promise)
      .mockResolvedValueOnce({ projectId: 'current', runtime: null, serverAvailability });

    const first = store.fetchState();
    const second = store.fetchState();
    await second;
    obsolete.resolve({ projectId: 'obsolete', runtime: null, serverAvailability });
    await first;

    expect(store.projectId).toBe('current');
    expect(store.loaded).toBe(true);
  });

  it('checks the accepted restart capability but leaves admission to the endpoint after read denial', async () => {
    const store = useRuntimeStore();
    vi.mocked(getRuntimeStatus).mockResolvedValueOnce({
      ...stoppedStatus,
      restart_server_available: true,
    });
    await store.fetchState();

    const readDenial = new OperatorApiError('runtime.status', 401, {
      error: 'Unauthorized',
      statusCode: 401,
    });
    vi.mocked(getRuntimeStatus).mockRejectedValueOnce(readDenial);
    await expect(store.refetch()).rejects.toBe(readDenial);
    expect(store.unauthorized).toBe(true);
    expect(store.restartServerAvailable).toBe(true);

    const restartDenial = new OperatorApiError('restart_server', 401, {
      error: 'Unauthorized',
      statusCode: 401,
    });
    vi.mocked(restartServerRequest).mockRejectedValueOnce(restartDenial);
    await expect(store.restartServer()).rejects.toBe(restartDenial);
    expect(restartServerRequest).toHaveBeenCalledTimes(1);

    await store.refetch();
    expect(store.unauthorized).toBe(false);
    expect(store.restartServerAvailable).toBe(false);
    await expect(store.restartServer()).rejects.toThrow('restart unavailable');
    expect(restartServerRequest).toHaveBeenCalledTimes(1);
  });
});
