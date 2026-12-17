import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createServer } from 'node:http';
import { consumeProviderRequest, ProviderInactivityTimeoutError, ProviderRequestDeadlineError, readBodyTextBestEffort } from '../../src/agents/llm-request-inactivity.js';
import { PublicationOutcomeUnknownError, type OutboundHttpEvent } from '../../src/contracts/index.js';
import { controlledResponse, pendingHeaders } from '../helpers/provider-inactivity.js';

afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

describe('best-effort request body consumption', () => {
  it('returns the consumed text unchanged', async () => {
    const response = new Response('body');
    const readText = jest.fn(async (_response: Response) => 'body');
    await expect(readBodyTextBestEffort({ signal: new AbortController().signal, onData() {}, onBodyDisposition() {}, readText }, response)).resolves.toBe('body');
    expect(readText).toHaveBeenCalledWith(response);
    expect(readText).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'ordinary failure', aborted: false, error: new TypeError('body failure'), rethrow: false },
    { name: 'independent AbortError', aborted: false, error: Object.assign(new Error('independent abort'), { name: 'AbortError' }), rethrow: false },
    { name: 'inactivity timeout', aborted: false, error: new ProviderInactivityTimeoutError(), rethrow: true },
    { name: 'absolute deadline', aborted: false, error: new ProviderRequestDeadlineError(), rethrow: true },
    { name: 'Error signal reason', aborted: true, error: new Error('owner stopped'), rethrow: true },
    { name: 'non-Error signal reason', aborted: true, error: { stopped: true }, rethrow: true },
    { name: 'AbortError on aborted signal', aborted: true, error: Object.assign(new Error('body aborted'), { name: 'AbortError' }), separateReason: new Error('owner reason'), rethrow: true },
    { name: 'unrelated error on aborted signal', aborted: true, error: new TypeError('unrelated failure'), separateReason: new Error('owner reason'), rethrow: false },
  ])('preserves catch identity/fallback for $name', async ({ aborted, error, separateReason, rethrow }) => {
    const controller = new AbortController();
    if (aborted) controller.abort(separateReason ?? error);
    const pending = readBodyTextBestEffort({
      signal: controller.signal,
      onData() {},
      onBodyDisposition() {},
      async readText() { throw error; },
    }, new Response(null));
    if (rethrow) await expect(pending).rejects.toBe(error);
    else await expect(pending).resolves.toBe('');
  });

  it.each(['owner', 'timeout'] as const)('leaves AbortError normalization to the outer %s scope', async cancellation => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const reason = { stopped: true };
    let effective!: AbortSignal;
    const remove = jest.spyOn(owner.signal, 'removeEventListener');
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      effective = init!.signal!;
      return new Response(new ReadableStream({
        start(controller) {
          effective.addEventListener('abort', () => controller.error(Object.assign(new Error('body aborted'), { name: 'AbortError' })), { once: true });
        },
      }));
    });
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, (response, context) => readBodyTextBestEffort(context, response)).catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    if (cancellation === 'owner') owner.abort(reason);
    else await jest.advanceTimersByTimeAsync(120000);
    expect(await pending).toBe(effective.reason);
    if (cancellation === 'owner') expect(await pending).toBe(reason);
    else {
      expect(await pending).toBeInstanceOf(ProviderInactivityTimeoutError);
      expect((await pending).message).toBe('Provider request inactive for 120000 ms.');
    }
    expect(remove).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('request-local inactivity scope', () => {
  it('expires continuous body traffic at the absolute 15-minute deadline and releases both timers', async () => {
    jest.useFakeTimers({ now: 0 });
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      stream = controlledResponse(init!.signal!); return stream.response;
    });
    const pending = consumeProviderRequest('https://test.invalid', {}, undefined,
      (response, context) => context.readText(response)).catch(error => error);
    await jest.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 14; i++) {
      await jest.advanceTimersByTimeAsync(60_000);
      stream.send(new TextEncoder().encode('data: still active\n\n'));
      await jest.advanceTimersByTimeAsync(0);
    }
    await jest.advanceTimersByTimeAsync(59_999);
    expect(jest.getTimerCount()).toBe(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(await pending).toBeInstanceOf(ProviderRequestDeadlineError);
    expect(stream.response.body!.locked).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['success', 'fetch failure', 'callback failure'] as const)('clears timer and owner listener on %s, with inert late activity', async outcome => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const remove = jest.spyOn(owner.signal, 'removeEventListener');
    const failure = new TypeError('independent failure');
    const mapped = new Error('mapped dispatch failure');
    const map = jest.fn((_error: unknown, _site: 'fetch' | 'read') => mapped);
    let effective!: AbortSignal;
    let activity: (() => void) | undefined;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      effective = init!.signal!;
      if (outcome === 'fetch failure') throw failure;
      return new Response(null);
    });
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, async (response, context) => {
      activity = context.onData;
      if (outcome === 'callback failure') throw failure;
      return context.readText(response);
    }, undefined, map);
    if (outcome === 'success') await expect(pending).resolves.toBe('');
    else await expect(pending).rejects.toBe(outcome === 'fetch failure' ? mapped : failure);
    if (outcome === 'fetch failure') {
      expect(map).toHaveBeenCalledTimes(1);
      expect(map).toHaveBeenCalledWith(failure, 'fetch');
    } else expect(map).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledTimes(1);
    activity?.();
    await jest.advanceTimersByTimeAsync(240000);
    owner.abort(new Error('late owner'));
    expect(effective.aborted).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });
  it('expires pending headers at exactly 120000ms, using only its effective signal and removing owner listener', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const remove = jest.spyOn(owner.signal, 'removeEventListener');
    let effective!: AbortSignal;
    jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      effective = init!.signal!;
      return pendingHeaders(effective);
    });
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, async () => 'unused').catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(119999);
      expect(effective.aborted).toBe(false);
      expect(jest.getTimerCount()).toBe(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(await pending).toBeInstanceOf(ProviderInactivityTimeoutError);
      expect(await pending).toBe(effective.reason);
      expect(owner.signal.aborted).toBe(false);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      await pending;
    }
  });

  it('prevents already-aborted fetch and forwards owner cancellation during headers immediately', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const reason = new Error('owner stopped');
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => pendingHeaders(init!.signal!));
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, async () => '').catch(error => error);
    try {
      owner.abort(reason);
      expect(jest.getTimerCount()).toBe(0);
      expect(await pending).toBe(reason);
      await expect(consumeProviderRequest('https://test.invalid', {}, owner.signal, async () => '')).rejects.toBe(reason);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      owner.abort(new Error('test cleanup'));
      await pending;
    }
  });

  it('prefers a racing owner only for the timeout path, not unrelated errors', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const reason = new Error('owner stopped');
    jest.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener('abort', () => { owner.abort(reason); reject(init!.signal!.reason); }, { once: true });
    }));
    const mapped = new Error('mapped dispatch failure');
    const events: OutboundHttpEvent[] = [];
    const map = jest.fn((_error: unknown, _site: 'fetch' | 'read') => {
      expect(events.at(-1)).toMatchObject({ event: 'outbound_http_terminal', outcome: 'failed', error_code: 'network' });
      return mapped;
    });
    const observation = {
      context: { service: 'provider', purpose: 'primary', endpoint: 'provider.chat', method: 'POST' } as const,
      emitter: (event: OutboundHttpEvent) => { events.push(event); },
    };
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, async () => '', observation, map).catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(120000);
      expect(await pending).toBe(reason);
      expect(map).not.toHaveBeenCalled();
      expect(events.at(-1)).toMatchObject({ event: 'outbound_http_terminal', outcome: 'cancelled', error_code: 'owner_abort' });
      const otherOwner = new AbortController();
      const unrelated = new TypeError('network fault');
      jest.mocked(fetch).mockImplementation(async () => { otherOwner.abort(reason); throw unrelated; });
      await expect(consumeProviderRequest('https://test.invalid', {}, otherOwner.signal, async () => '', observation, map)).rejects.toBe(mapped);
      expect(map).toHaveBeenCalledTimes(1);
      expect(map).toHaveBeenCalledWith(unrelated, 'fetch');
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      await pending;
    }
  });

  it.each(['fetch', 'terminal'] as const)('propagates fatal uncertainty from %s before mapping and without cleanup', async stage => {
    jest.useFakeTimers();
    const owner = new AbortController();
    const remove = jest.spyOn(owner.signal, 'removeEventListener');
    const fatal = new PublicationOutcomeUnknownError();
    const map = jest.fn((_error: unknown) => new Error('mapped dispatch failure'));
    const consume = jest.fn(async () => 'unused');
    const onFinished = jest.fn();
    const emitter = jest.fn((event: OutboundHttpEvent) => {
      if (event.event === 'outbound_http_terminal') throw fatal;
    });
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(stage === 'fetch' ? fatal : new TypeError('network failure'));
    await expect(consumeProviderRequest('https://test.invalid', {}, owner.signal, consume, {
      context: { service: 'provider', purpose: 'primary', endpoint: 'provider.chat', method: 'POST' },
      emitter,
      onFinished,
    }, map)).rejects.toBe(fatal);
    expect(emitter.mock.calls.map(([event]) => event.event)).toEqual(stage === 'fetch'
      ? ['outbound_http_dispatch']
      : ['outbound_http_dispatch', 'outbound_http_terminal']);
    expect(map).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    // Do not advance the virtual clock after injected publication uncertainty.
  });

  it('consumes bytes over several windows with Response.text UTF-8/BOM semantics and releases its reader', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    let stream!: ReturnType<typeof controlledResponse>;
    let effective!: AbortSignal;
    let activity!: () => void;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      effective = init!.signal!; stream = controlledResponse(effective); return stream.response;
    });
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, async (response, context) => {
      activity = context.onData;
      return context.readText(response);
    });
    try {
      await jest.advanceTimersByTimeAsync(0);
      const chunks = [new Uint8Array([0xef]), new Uint8Array([0xbb, 0xbf, 0xc3]), new Uint8Array([0xa9, 0xff])];
      for (const chunk of chunks) { await jest.advanceTimersByTimeAsync(119000); stream.send(chunk); await jest.advanceTimersByTimeAsync(0); }
      stream.close();
      expect(await pending).toBe(await new Response(Buffer.concat(chunks)).text());
      expect(stream.response.body!.locked).toBe(false);
      activity();
      await jest.advanceTimersByTimeAsync(240000);
      expect(effective.aborted).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      await pending.catch(() => {});
      stream?.close();
    }
  });

  it('empty chunks and headers do not renew body silence; callback rejection clears scope', async () => {
    jest.useFakeTimers();
    const owner = new AbortController();
    let stream!: ReturnType<typeof controlledResponse>;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      stream = controlledResponse(init!.signal!); return stream.response;
    });
    const pending = consumeProviderRequest('https://test.invalid', {}, owner.signal, (response, context) => context.readText(response)).catch(error => error);
    try {
      await jest.advanceTimersByTimeAsync(119000);
      stream.send(new Uint8Array());
      await jest.advanceTimersByTimeAsync(1000);
      expect(await pending).toBeInstanceOf(ProviderInactivityTimeoutError);
      expect(stream.response.body!.locked).toBe(false);
      const failure = new Error('parse failure');
      await expect(consumeProviderRequest('https://test.invalid', {}, owner.signal, async () => { stream.close(); throw failure; })).rejects.toBe(failure);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      owner.abort(new Error('test cleanup'));
      stream?.close();
      await pending;
    }
  });

  it.each(['headers', 'body'] as const)('aborts real Node fetch during %s with exact timeout and owner identities', async phase => {
    // Only the application timer is virtual; native socket/Undici scheduling remains real.
    const nativeFetch = globalThis.fetch;
    let observed!: () => void;
    let arrived = new Promise<void>(resolve => { observed = resolve; });
    const server = createServer((_request, response) => {
      if (phase === 'body') { response.writeHead(200); response.write('partial'); }
      observed();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected local TCP address');
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'performance', 'queueMicrotask'] });
    let effective!: AbortSignal;
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      effective = init!.signal!; return nativeFetch(url, init);
    });
    try {
      for (const cancellation of ['timeout', 'owner'] as const) {
        const owner = new AbortController();
        const reason = new Error('native owner stopped');
        let consuming!: () => void;
        const bodyStarted = new Promise<void>(resolve => { consuming = resolve; });
        const pending = consumeProviderRequest(`http://127.0.0.1:${address.port}`, {}, owner.signal, async (response, context) => {
          consuming(); return context.readText(response);
        }).catch(error => error);
        try {
          await arrived;
          if (phase === 'body') await bodyStarted;
          if (cancellation === 'timeout') await jest.advanceTimersByTimeAsync(120000);
          else owner.abort(reason);
          const error = await pending;
          if (cancellation === 'timeout') expect(error).toBeInstanceOf(ProviderInactivityTimeoutError);
          else expect(error).toBe(reason);
          expect(error).toBe(effective.reason);
          expect(jest.getTimerCount()).toBe(0);
          arrived = new Promise<void>(resolve => { observed = resolve; });
        } finally {
          owner.abort(new Error('test cleanup'));
          await pending;
        }
      }
    } finally {
      jest.useRealTimers();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
