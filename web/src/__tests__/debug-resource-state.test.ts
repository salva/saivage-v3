import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DebugErrorsResponse } from '../api/types';

const api = vi.hoisted(() => ({
  getDebugErrors: vi.fn(),
  listProcesses: vi.fn(),
  getDoctor: vi.fn(),
}));

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  ...api,
}));

import { useDebugStore } from '../stores/debug';
import { OperatorApiError } from '../api/client';

const firstReceipt = '2026-03-01T10:00:00.000Z';
const laterReceipt = '2026-03-01T11:00:00.000Z';
const initialResponse = {
  errors: [{ id: 'initial', kind: 'runtime_diagnostic', timestamp: '2026-02-25T12:00:00.000Z', error_message: 'Synthetic diagnostic' }],
  total: 1,
} satisfies DebugErrorsResponse;
const emptyResponse = { errors: [], total: 0 } satisfies DebugErrorsResponse;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('Debug Errors resource state', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(firstReceipt));
  });

  afterEach(() => vi.useRealTimers());

  it('timestamps accepted rows and advances the observation for a successful empty replacement', async () => {
    const errorsRequest = deferred<DebugErrorsResponse>();
    const emptyRequest = deferred<DebugErrorsResponse>();
    api.getDebugErrors.mockReturnValueOnce(errorsRequest.promise).mockReturnValueOnce(emptyRequest.promise);
    const store = useDebugStore();

    const errorsAction = store.fetchErrors();
    expect(store.errorsLoading).toBe(true);
    expect(store.errorsObservedAt).toBeNull();
    errorsRequest.resolve(initialResponse);
    await errorsAction;

    expect(store.errorsLoading).toBe(false);
    expect(store.errorsError).toBeNull();
    expect(store.errorsObservedAt).toBe(firstReceipt);
    expect(store.errors[0]?.id).toBe('initial');

    vi.setSystemTime(new Date('2026-03-01T10:30:00.000Z'));
    const refresh = store.fetchErrors();
    expect(store.errorsLoading).toBe(true);
    expect(store.errorsObservedAt).toBe(firstReceipt);
    expect(store.errors[0]?.id).toBe('initial');
    vi.setSystemTime(new Date(laterReceipt));
    emptyRequest.resolve(emptyResponse);
    await refresh;
    expect(store.errorsLoading).toBe(false);
    expect(store.errors).toEqual([]);
    expect(store.errorsObservedAt).toBe(laterReceipt);
  });

  it('records and rethrows a denied refresh without replacing or stamping the prior observation', async () => {
    const errorsRequest = deferred<DebugErrorsResponse>();
    api.getDebugErrors.mockResolvedValueOnce(initialResponse).mockReturnValueOnce(errorsRequest.promise);
    const store = useDebugStore();
    await store.fetchErrors();
    vi.setSystemTime(new Date(laterReceipt));
    const expectedFailure = new OperatorApiError('debug.errors', 401, { error: 'Unauthorized', statusCode: 401 });

    const errorsAction = store.fetchErrors().catch((error: unknown) => error);
    errorsRequest.reject(expectedFailure);

    expect(await errorsAction).toBe(expectedFailure);
    expect(store.errorsLoading).toBe(false);
    expect(store.errorsError).toBe(expectedFailure.message);
    expect(store.errors[0]?.id).toBe('initial');
    expect(store.errorsObservedAt).toBe(firstReceipt);
  });

  it('ignores a superseded success and a disposed completion after an accepted observation', async () => {
    const superseded = deferred<DebugErrorsResponse>();
    const disposed = deferred<DebugErrorsResponse>();
    api.getDebugErrors.mockReturnValueOnce(superseded.promise).mockResolvedValueOnce(initialResponse).mockReturnValueOnce(disposed.promise);
    const store = useDebugStore();
    const older = store.fetchErrors();
    await store.fetchErrors();
    expect((api.getDebugErrors.mock.calls[0]![0] as AbortSignal).aborted).toBe(true);
    vi.setSystemTime(new Date(laterReceipt));
    superseded.resolve(emptyResponse);
    await older;
    expect(store.errors[0]?.id).toBe('initial');
    expect(store.errorsObservedAt).toBe(firstReceipt);

    const last = store.fetchErrors();
    store.$dispose();
    expect((api.getDebugErrors.mock.calls[2]![0] as AbortSignal).aborted).toBe(true);
    disposed.resolve(emptyResponse);
    await last;
    expect(store.errorsLoading).toBe(false);
    expect(store.errors[0]?.id).toBe('initial');
    expect(store.errorsObservedAt).toBe(firstReceipt);
  });

  it('suppresses stale Errors failure while independent process/Doctor observations retain last-good values', async () => {
    const first = deferred<DebugErrorsResponse>();
    const second = deferred<DebugErrorsResponse>();
    api.getDebugErrors.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    api.listProcesses.mockResolvedValueOnce({ processes: [{ id: 'retained' }] }).mockRejectedValueOnce(new Error('offline'));
    api.getDoctor.mockResolvedValueOnce({ status: 'ok', checks: [{ name: 'retained' }], issues: [] }).mockRejectedValueOnce(new Error('offline'));
    const store = useDebugStore();
    const a = store.fetchErrors();
    const b = store.fetchErrors();
    await Promise.all([store.fetchProcesses(), store.fetchDoctor()]);
    first.reject(new Error('superseded'));
    await a;
    expect(store.errorsError).toBeNull();
    expect(store.errorsLoading).toBe(true);
    await Promise.all([store.fetchProcesses(), store.fetchDoctor()]);
    expect(store.processes).toEqual([{ id: 'retained' }]);
    expect(store.processesError).toBe('Failed to fetch processes');
    expect(store.doctorStatus).toBe('ok');
    expect(store.doctorChecks).toEqual([{ name: 'retained' }]);
    expect(store.doctorError).toBe('Failed to fetch doctor diagnostics');
    expect(store.errorsObservedAt).toBeNull();
    second.resolve(emptyResponse);
    await b;
    expect(store.errorsLoading).toBe(false);
    expect(store.errorsObservedAt).toBe(firstReceipt);
  });
});
