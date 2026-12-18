import { describe, expect, it, jest } from '@jest/globals';

import { readOpenAICodexStream } from '../../src/agents/llm-codex-parser.js';
import { LlmRequestError, type LlmTransportFailure } from '../../src/contracts/llm-failure.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/index.js';

const encoder = new TextEncoder();

function stream(...chunks: string[]): ReadableStream<Uint8Array> {
  return byteStream(...chunks.map((chunk) => encoder.encode(chunk)));
}

function byteStream(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function event(value: Record<string, unknown>): string {
  return `data: ${JSON.stringify(value)}\n\n`;
}

function message(text: string | string[], extra: Record<string, unknown> = {}): string {
  const parts = (Array.isArray(text) ? text : [text]).map((value) => ({ type: 'output_text', text: value }));
  return event({ type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: parts, ...extra } });
}

function completion(id = 'resp_test'): string {
  return event({ type: 'response.completed', response: { id } });
}

function finalizedTool(): string {
  return event({
    type: 'response.output_item.done',
    item: { type: 'function_call', id: 'item-1', call_id: 'call-original', name: 'lookup', arguments: '{"city":"Madrid"}' },
  });
}

async function expectParseError(body: ReadableStream<Uint8Array>, expectedMessage?: string): Promise<void> {
  try {
    await readOpenAICodexStream(body, 200);
  } catch (error) {
    expect(error).toBeInstanceOf(LlmRequestError);
    const failure = (error as LlmRequestError).failure;
    expect(failure.kind).toBe('parse_error');
    expect(failure.provider).toBe('openai-codex');
    if (expectedMessage !== undefined) expect(failure.message).toBe(expectedMessage);
    return;
  }
  throw new Error('Expected OpenAI Codex stream parse failure.');
}

async function expectFailure(body: ReadableStream<Uint8Array>, expected: LlmTransportFailure): Promise<void> {
  try {
    await readOpenAICodexStream(body, 200);
  } catch (error) {
    expect(error).toBeInstanceOf(LlmRequestError);
    expect((error as LlmRequestError).failure).toEqual(expected);
    return;
  }
  throw new Error(`Expected OpenAI Codex ${expected.kind} failure.`);
}

describe('OpenAI Codex stream parser', () => {
  const member = (id: string, index?: number, extra: Record<string, unknown> = {}, added = false) => event({
    type: added ? 'response.output_item.added' : 'response.output_item.done',
    output_index: index, item: { type: 'function_call', call_id: id, id: `item-${id}`, name: 'read', arguments: '{}', ...extra },
  });
  it.each([true, false])('orders interleaved declarations independently of reverse finals (indexed %s)', async indexed => {
    const source = member('a', indexed ? 3 : undefined, { status: 'in_progress' }, true)
      + member('b', indexed ? 1 : undefined, {}, true)
      + member('c', indexed ? 2 : undefined)
      + member('b') + member('a') + completion();
    const result = await readOpenAICodexStream(stream(source), 200);
    expect(result).toMatchObject({ kind: 'tool_calls', tool_calls: (indexed ? ['b', 'c', 'a'] : ['a', 'b', 'c']).map(id => ({ id })) });
  });
  it.each([
    member('b'), member('b', 0), member('b', -1), member('b', 2, { id: 'item-a' }),
    member('item-a', 2), member('a', 2), member('a', 0, { id: 'other' }),
    member('a', 0, { name: 'other' }), member('a', 0, { arguments: '' }),
    member('a', 0, {}, true), member('b', 2, {}, true), member('b', 2, { arguments: [] }),
    member('b', 2, { arguments: null }, true), member('b', 2, { status: 'incomplete' }),
    event({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning' } }),
    event({ type: 'response.output_item.added', item: { type: 'reasoning', id: 'item-a' } }),
    event({ type: 'response.incomplete' }),
    event({ type: 'response.completed', response: { id: 'x', status: 'incomplete' } }),
    event({ type: 'response.completed', response: { id: 'x', output: [{ type: 'function_call', call_id: 'a', status: 'incomplete' }] } }),
  ])('does not execute a prefix before ambiguous or incomplete event %#', async later => {
    await expectParseError(stream(member('a', 0) + later + completion()));
  });
  it.each([message('done'), finalizedTool()])('uses only the first terminal response usage for either result %#', async (output) => {
    // https://raw.githubusercontent.com/openai/codex/main/codex-rs/codex-api/src/sse/responses.rs
    const terminal = event({ type: 'response.completed', response: { id: 'usage', usage: {
      input_tokens: 100, output_tokens: 10, total_tokens: 110,
      input_tokens_details: { cached_tokens: 40, cache_write_tokens: 99 },
      output_tokens_details: { reasoning_tokens: 5 }, extra: 'ignored',
    } } });
    const prefix = event({ type: 'response.created', response: { usage: { input_tokens: -1 } } }) + output;
    const split = terminal.indexOf('cached_tokens') + 5;
    const result = await readOpenAICodexStream(stream(prefix + terminal.slice(0, split), terminal.slice(split) + completion()), 200);
    expect(result.usage).toEqual({ prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cached_input_tokens: 40, reasoning_output_tokens: 5 });
  });
  it.each([undefined, null, {}, { input_tokens_details: null }])('keeps terminal omissions unknown %#', async usage => {
    const result = await readOpenAICodexStream(stream(message('ok') + event({ type: 'response.completed', response: { id: 'usage', usage } })), 200);
    expect(result).toEqual({ kind: 'message', content: 'ok' });
  });
  it.each([
    { wire: { input_tokens: 7, output_tokens: null, total_tokens: null }, expected: { prompt_tokens: 7 } },
    { wire: { input_tokens_details: { cached_tokens: 4 }, output_tokens_details: { reasoning_tokens: null } }, expected: { cached_input_tokens: 4 } },
    { wire: { output_tokens_details: { reasoning_tokens: 3 } }, expected: { reasoning_output_tokens: 3 } },
    { wire: { input_tokens: 0, output_tokens: 0, total_tokens: 0 }, expected: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } },
  ])('retains partial/detail-only terminal facts without deriving missing counters %#', async ({ wire, expected }) => {
    const result = await readOpenAICodexStream(stream(finalizedTool() + event({ type: 'response.completed', response: { id: 'partial', usage: wire } })), 200);
    expect(result.kind).toBe('tool_calls');
    expect(result.usage).toEqual(expected);
  });
  it('does not use nonterminal usage when the terminal response omits it', async () => {
    const earlier = event({ type: 'response.created', response: { usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 40 } } } });
    expect(await readOpenAICodexStream(stream(earlier + message('ok') + completion()), 200)).toEqual({ kind: 'message', content: 'ok' });
  });
  it('returns terminal detail-only zero promptly even when stream and cancellation never settle', async () => {
    const cancel = jest.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(encoder.encode(message('ok') + event({ type: 'response.completed', response: { id: 'zero', usage: { input_tokens_details: { cached_tokens: 0 } } } })));
    }, cancel });
    const result = await readOpenAICodexStream(body, 200);
    expect(result.usage).toEqual({ cached_input_tokens: 0 });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(false);
  });
  it('rejects malformed terminal usage without retaining raw values', async () => {
    await expectFailure(stream(message('ok') + event({ type: 'response.completed', response: { id: 'bad', usage: { output_tokens: 'private-value' } } })), {
      kind: 'parse_error', provider: 'openai-codex', message: 'Invalid provider token usage at usage.output_tokens.',
    });
  });
  it('reports consumed push and EOF data outputs only, stopping activity at valid completion', async () => {
    let count = 0;
    const onData = () => { count++; };
    await expect(readOpenAICodexStream(stream(': ignored\n\nevent: unused\nunknown: ignored\n\n', message('ok') + completion() + event({ type: 'unused' })), 200, undefined, onData)).resolves.toEqual({ kind: 'message', content: 'ok' });
    expect(count).toBe(2);
    count = 0;
    await expect(readOpenAICodexStream(stream(message('EOF') + completion().trimEnd()), 200, undefined, onData)).resolves.toEqual({ kind: 'message', content: 'EOF' });
    expect(count).toBe(2);
    count = 0;
    await expect(readOpenAICodexStream(stream('data:\n\n'), 200, undefined, onData)).rejects.toMatchObject({ failure: { kind: 'parse_error' } });
    expect(count).toBe(1);
  });
  it.each(['response.output_item.done', 'response.function_call_arguments.done'])('validates only the selected new final name for %s', async (type) => {
    const done = (name: unknown) => event(type === 'response.output_item.done'
      ? { type, item: { type: 'function_call', call_id: 'call-original', id: 'item-1', name } }
      : { type, item_id: 'item-1', name });
    const added = (name: unknown) => event({ type: 'response.output_item.added', item: { type: 'function_call', call_id: 'call-original', id: 'item-1', name, arguments: '' } })
      + event({ type: 'response.function_call_arguments.delta', item_id: 'item-1', delta: '{"city":' })
      + event({ type: 'response.function_call_arguments.delta', call_id: 'call-original', delta: '"Madrid"}' });
    const invalidNames = [undefined, null, '', 7, { secret: 'must not be disclosed' }, ['lookup']];
    const errorMessage = 'OpenAI Codex finalized function name must be a nonempty string.';
    for (const name of invalidNames) {
      // A nameless completion consumes the raw provisional value, never a string coercion.
      await expectParseError(stream(added(name) + done(undefined) + finalizedTool() + completion()), errorMessage);
      await expectParseError(stream(added(undefined) + done(name) + finalizedTool() + completion()), errorMessage);
      if (name !== undefined && name !== null)
        await expectParseError(stream(added('lookup') + done(name) + finalizedTool() + completion()), errorMessage);
      await expect(readOpenAICodexStream(stream(added(name) + done('late-tool') + completion()), 200)).resolves.toEqual({
        kind: 'tool_calls', tool_calls: [{ id: 'call-original', type: 'function', function: { name: 'late-tool', arguments: '{"city":"Madrid"}' } }],
      });
    }
    for (const name of [undefined, null]) {
      await expect(readOpenAICodexStream(stream(added('lookup') + done(name) + completion()), 200)).resolves.toEqual({
        kind: 'tool_calls', tool_calls: [{ id: 'call-original', type: 'function', function: { name: 'lookup', arguments: '{"city":"Madrid"}' } }],
      });
    }
  });

  it('validates standalone completed names without imposing a registry or trimming and ignores a nameless duplicate', async () => {
    for (const name of [undefined, null, '', 7, {}, []]) {
      await expectParseError(stream(event({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call-original', name, arguments: '{"city":"Madrid"}' } }) + finalizedTool() + completion()));
    }
    for (const name of ['unregistered-tool', ' ']) {
      const source = event({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call-original', id: 'item-1', name, arguments: '{"city":"Madrid"}' } })
        + event({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call-original', id: 'item-1' } });
      await expect(readOpenAICodexStream(stream(source + completion()), 200)).resolves.toEqual({
        kind: 'tool_calls', tool_calls: [{ id: 'call-original', type: 'function', function: { name, arguments: '{"city":"Madrid"}' } }],
      });
    }
  });

  it.each([new DOMException('stream stopped', 'AbortError'), Object.assign(new Error('stream stopped'), { name: 'AbortError' }), { owner: 'stopped' }])('preserves exact stream cancellation identity and releases its lock: %p', async (reason) => {
    const controller = new AbortController();
    controller.abort(reason);
    const body = new ReadableStream<Uint8Array>({ pull(streamController) { streamController.error(reason); } });
    await expect(readOpenAICodexStream(body, 200, controller.signal)).rejects.toBe(reason);
    expect(body.locked).toBe(false);
  });

  it('does not relabel an unrelated stream failure when its signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('owner stopped'));
    const body = new ReadableStream<Uint8Array>({ pull(streamController) { streamController.error(new Error('different failure')); } });
    await expect(readOpenAICodexStream(body, 200, controller.signal)).rejects.toMatchObject({ failure: { kind: 'body_read_error' } });
    expect(body.locked).toBe(false);
  });

  it('rejects a partial candidate by failed operation, exposing only allowlisted own data codes', async () => {
    const get = jest.fn(() => { throw new Error('Must not invoke accessor'); });
    const cases = [
      [Object.assign(new Error('synthetic-private-message'), { code: 'UND_ERR_SOCKET', cause: { code: 'EPIPE' } }), 'UND_ERR_SOCKET'],
      [Object.assign(new SyntaxError('synthetic-private-syntax', { cause: { code: 'ECONNRESET', message: 'synthetic-private-nested' } }), { code: 'synthetic-private-code' }), 'ECONNRESET'],
      [Object.assign(new Error('synthetic-private-message', { cause: { code: 'synthetic-private-nested-code', cause: { code: 'ETIMEDOUT' } } }), { stack: 'synthetic-private-stack' }), undefined],
      [new Error('synthetic-private-message mentioning EPIPE'), undefined],
      [Object.defineProperties(new Error('synthetic-private-message'), { code: { get }, cause: { get } }), undefined],
    ] as const;
    for (const [reason, code] of cases) {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start(value) {
        controller = value;
        value.enqueue(encoder.encode(message('partial candidate')));
      } });
      const onData = jest.fn(() => controller.error(reason));
      const expected = `OpenAI Codex response body read interrupted.${code ? ` (${code})` : ''}`;
      await expect(readOpenAICodexStream(body, 201, undefined, onData)).rejects.toMatchObject({
        message: expected, failure: { kind: 'body_read_error', provider: 'openai-codex', status: 201, message: expected },
      });
      expect(onData).toHaveBeenCalledTimes(1);
      expect(body.locked).toBe(false);
    }
    expect(get).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps malformed delivered JSON private (image input=%s)', async imageBearing => {
    await expect(readOpenAICodexStream(stream('data: synthetic-private-json\n\n'), 200, undefined, undefined, imageBearing))
      .rejects.toMatchObject({ failure: { kind: 'parse_error', message: 'Invalid JSON payload in OpenAI Codex stream.' } });
  });

  it('uses a fixed parse reason for invalid UTF-8', async () => {
    await expectParseError(byteStream(Uint8Array.of(0xff)), 'Malformed OpenAI Codex stream.');
  });

  it.each([
    ['delta', 'OpenAI Codex argument delta targets an unknown function call.'],
    ['done', 'OpenAI Codex completed arguments target an unknown function call.'],
  ])('keeps the unknown-target %s identifier private', async (suffix, reason) => {
    await expectParseError(stream(event({
      type: `response.function_call_arguments.${suffix}`, item_id: `synthetic-private-id-${suffix}`,
      delta: '{}', arguments: '{}',
    })), reason);
  });

  it('rethrows an independent AbortError unchanged and releases the reader', async () => {
    const reason = new DOMException('independent native abort', 'AbortError');
    const owner = new AbortController();
    const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.error(reason); } });
    await expect(readOpenAICodexStream(body, 200, owner.signal)).rejects.toBe(reason);
    expect(owner.signal.aborted).toBe(false);
    expect(body.locked).toBe(false);
  });

  it('keeps classified and fatal read failures by identity with only ordinary cleanup', async () => {
    const classified = new LlmRequestError({ kind: 'parse_error', provider: 'openai-codex', message: 'classified' });
    const fatal = new PublicationOutcomeUnknownError();
    for (const reason of [classified, fatal]) {
      const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.error(reason); } });
      const reader = body.getReader();
      jest.spyOn(body, 'getReader').mockReturnValue(reader);
      const read = jest.spyOn(reader, 'read');
      const cancel = jest.spyOn(reader, 'cancel');
      const release = jest.spyOn(reader, 'releaseLock');
      const disposition = jest.fn();
      await expect(readOpenAICodexStream(body, 200, undefined, undefined, false, disposition)).rejects.toBe(reason);
      expect(read).toHaveBeenCalledTimes(1);
      expect(cancel).toHaveBeenCalledTimes(reason === fatal ? 0 : 1);
      expect(release).toHaveBeenCalledTimes(reason === fatal ? 0 : 1);
      expect(disposition.mock.calls).toEqual([['incomplete']]);
    }
  });

  it.each([
    { type: 'response.output_item.added', item: { type: 'function_call', name: 'lookup' } },
    { type: 'response.output_item.done', item: { type: 'function_call', name: 'lookup', arguments: '{}' } },
    { type: 'response.output_item.done', item: { type: 'function_call', call_id: 7, id: 'real-item', name: 'lookup' } },
    { type: 'response.output_item.done', item: { type: 'function_call', call_id: '', id: 'real-item', name: 'lookup' } },
    { type: 'response.output_item.done', item: { type: 'function_call', call_id: null, id: 'real-item', name: 'lookup' } },
    { type: 'response.function_call_arguments.delta', item_id: 'unknown', delta: '{}' },
    { type: 'response.function_call_arguments.delta', item_id: 7, delta: '{}' },
    { type: 'response.function_call_arguments.delta', item_id: 'item-1', delta: 7 },
    { type: 'response.function_call_arguments.delta', item_id: 'item-1' },
    { type: 'response.function_call_arguments.delta', delta: '{}' },
    { type: 'response.function_call_arguments.done', item_id: 'unknown', arguments: '{}' },
  ])('rejects unusable function identity or targeted arguments at consumption: %p', async (invalid) => {
    const added = event({ type: 'response.output_item.added', item: { type: 'function_call', call_id: 'call-original', id: 'item-1', name: 'lookup' } });
    await expectParseError(stream(added + event(invalid) + finalizedTool() + completion()));
  });

  it('assembles interleaved real aliases and deduplicates two done events, removing both finalized aliases', async () => {
    const source = event({ type: 'response.output_item.added', item: { type: 'function_call', call_id: 'call-a', id: 'item-a', name: 'a' } })
      + event({ type: 'response.output_item.added', item: { type: 'function_call', id: 'item-b', name: 'b' } })
      + event({ type: 'response.function_call_arguments.delta', item_id: 'item-a', delta: '{"a":' })
      + event({ type: 'response.function_call_arguments.delta', call_id: 'item-b', delta: '{}' })
      + event({ type: 'response.function_call_arguments.delta', call_id: 'call-a', delta: '1}' })
      + event({ type: 'response.function_call_arguments.done', call_id: 'call-a' })
      + event({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call-a', id: 'item-a', name: 'a', arguments: '{"a":1}' } })
      + event({ type: 'response.function_call_arguments.done', item_id: 'item-b' });
    await expect(readOpenAICodexStream(stream(source + completion()), 200)).resolves.toEqual({ kind: 'tool_calls', tool_calls: [
      { id: 'call-a', type: 'function', function: { name: 'a', arguments: '{"a":1}' } },
      { id: 'item-b', type: 'function', function: { name: 'b', arguments: '{}' } },
    ] });
    await expectParseError(stream(source + event({ type: 'response.function_call_arguments.delta', item_id: 'item-a', delta: 'late' }) + completion()));
  });

  it('uses the completed message instead of repeated, overlapping, or nested done text across chunk and multibyte boundaries', async () => {
    const source = event({ type: 'response.output_text.delta', delta: 'a' })
      + event({ type: 'response.output_text.delta', delta: 'a' })
      + event({ type: 'response.output_text.delta', delta: 'ab' })
      + event({ type: 'response.output_text.delta', delta: 'b' })
      + event({ type: 'response.content_part.done', part: { type: 'output_text', text: 'nested wrong' } })
      + event({ type: 'response.output_text.done', text: 'also wrong' })
      + message('authoritative résumé 🚀')
      + completion();
    const bytes = encoder.encode(source);
    const accentedByte = bytes.indexOf(0xc3);
    const rocketByte = bytes.indexOf(0xf0);
    const body = byteStream(
      bytes.slice(0, 17),
      bytes.slice(17, accentedByte + 1),
      bytes.slice(accentedByte + 1, rocketByte + 2),
      bytes.slice(rocketByte + 2),
    );

    await expect(readOpenAICodexStream(body, 200)).resolves.toEqual({ kind: 'message', content: 'authoritative résumé 🚀' });
  });

  it('replaces commentary with the later final-answer message', async () => {
    const body = stream(message('working', { phase: 'commentary' }) + message('done', { phase: 'final_answer' }) + completion());
    await expect(readOpenAICodexStream(body, 200)).resolves.toEqual({ kind: 'message', content: 'done' });
  });

  it('replaces one unphased completed message with the next', async () => {
    await expect(readOpenAICodexStream(stream(message('first') + message('second') + completion()), 200))
      .resolves.toEqual({ kind: 'message', content: 'second' });
  });

  it('concatenates output_text members of one completed message in array order', async () => {
    await expect(readOpenAICodexStream(stream(message(['one', 'two', 'three']) + completion()), 200))
      .resolves.toEqual({ kind: 'message', content: 'onetwothree' });
  });

  it('completes without physical closure and releases the reader lock', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(message('done') + completion()));
      },
    });

    await expect(readOpenAICodexStream(body, 200)).resolves.toEqual({ kind: 'message', content: 'done' });
    expect(body.locked).toBe(false);
  });

  it.each(['pending', 'rejected'] as const)('preserves completion and failures without awaiting %s cancellation', async (cancellation) => {
    const abortReason = new Error('owner stopped');
    for (const outcome of ['completion', 'parse', 'provider', 'abort'] as const) {
      const cancel = jest.fn(() => cancellation === 'pending'
        ? new Promise<void>(() => {})
        : Promise.reject(new Error('cancel failed')));
      const abort = new AbortController();
      const source = outcome === 'parse' ? 'data: {bad}\n\n'
        : outcome === 'provider' ? event({ type: 'error', error: { code: 'server_is_overloaded', message: 'busy' } })
        : message('done') + completion();
      const body = new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(encoder.encode(source)); },
        cancel,
      });
      const result = readOpenAICodexStream(body, 200, abort.signal, () => {
        if (outcome === 'abort') {
          abort.abort(abortReason);
          throw abortReason;
        }
      });
      if (outcome === 'completion') {
        await expect(result).resolves.toEqual({ kind: 'message', content: 'done' });
      } else if (outcome === 'abort') {
        await expect(result).rejects.toBe(abortReason);
      } else {
        await expect(result).rejects.toMatchObject({ failure: {
          kind: outcome === 'parse' ? 'parse_error' : 'server_overloaded',
          provider: 'openai-codex',
          ...(outcome === 'provider' ? { message: 'OpenAI Codex stream error: server_is_overloaded: busy' } : {}),
        } });
      }
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(body.locked).toBe(false);
    }
  });

  it.each([
    ['completion', message('done') + completion().trimEnd()],
    ['truncation', message('candidate')],
    ['parse', 'data: {bad}'],
  ])('does not cancel after natural EOF, including EOF-finalized %s', async (outcome, source) => {
    const body = stream(source);
    const reader = body.getReader();
    jest.spyOn(body, 'getReader').mockReturnValue(reader);
    const cancel = jest.spyOn(reader, 'cancel');
    if (outcome === 'completion') {
      await expect(readOpenAICodexStream(body, 200)).resolves.toEqual({ kind: 'message', content: 'done' });
    } else {
      await expectParseError(body);
    }
    expect(cancel).not.toHaveBeenCalled();
    expect(body.locked).toBe(false);
  });

  it('consumes a valid completion event dispatched only by EOF finalization', async () => {
    const unterminatedCompletion = 'data: {"type":"response.completed","response":{"id":"resp_test"}}';
    await expect(readOpenAICodexStream(stream(message('done') + unterminatedCompletion), 200))
      .resolves.toEqual({ kind: 'message', content: 'done' });
  });

  it('fails physical EOF after a completed message but before valid completion', async () => {
    try {
      await readOpenAICodexStream(stream(message('candidate')), 200);
    } catch (error) {
      expect(error).toBeInstanceOf(LlmRequestError);
      expect((error as LlmRequestError).failure).toMatchObject({
        kind: 'parse_error',
        provider: 'openai-codex',
        message: 'OpenAI Codex stream truncated before response.completed.',
      });
      return;
    }
    throw new Error('Expected incomplete OpenAI Codex stream failure.');
  });

  it.each([
    ['message', message('candidate')],
    ['finalized tool call', finalizedTool()],
  ])('treats [DONE] after a %s candidate as truncation', async (_name, candidate) => {
    await expectParseError(stream(candidate + 'data: [DONE]\n\n' + completion()));
  });

  it('fails physical EOF after deltas without a completed result', async () => {
    await expectParseError(stream(event({ type: 'response.output_text.delta', delta: 'provisional' })));
  });

  it('fails valid completion without a finalized tool call or completed message', async () => {
    await expectParseError(stream(completion()));
  });

  it.each([
    ['missing response', { type: 'response.completed' }],
    ['null response', { type: 'response.completed', response: null }],
    ['array response', { type: 'response.completed', response: [] }],
    ['non-object response', { type: 'response.completed', response: 'resp_test' }],
    ['missing response id', { type: 'response.completed', response: {} }],
    ['non-string response id', { type: 'response.completed', response: { id: 7 } }],
  ])('rejects completion with %s after both candidate kinds and cannot be rescued', async (_name, invalidCompletion) => {
    for (const candidate of [message('candidate'), finalizedTool()]) {
      await expectParseError(stream(candidate + event(invalidCompletion) + completion('resp_later')));
    }
  });

  it('returns finalized tools before a completed message', async () => {
    await expect(readOpenAICodexStream(stream(finalizedTool() + message('ignored') + completion()), 200)).resolves.toEqual({
      kind: 'tool_calls',
      tool_calls: [{
        id: 'call-original',
        type: 'function',
        function: { name: 'lookup', arguments: '{"city":"Madrid"}' },
      }],
    });
  });

  it('preserves fragmented function-call assembly and original identity until valid completion', async () => {
    const source = event({
      type: 'response.output_item.added',
      item: { type: 'function_call', id: 'item-1', call_id: 'call-original', name: 'lookup', arguments: '' },
    }) + event({ type: 'response.function_call_arguments.delta', item_id: 'item-1', delta: '{"city":' })
      + event({ type: 'response.function_call_arguments.delta', item_id: 'item-1', delta: '"Madrid"}' })
      + event({ type: 'response.function_call_arguments.done', item_id: 'item-1', call_id: 'call-original' })
      + completion();
    const body = stream(source.slice(0, 73), source.slice(73, 181), source.slice(181));

    await expect(readOpenAICodexStream(body, 200)).resolves.toEqual({
      kind: 'tool_calls',
      tool_calls: [{ id: 'call-original', type: 'function', function: { name: 'lookup', arguments: '{"city":"Madrid"}' } }],
    });
  });

  it.each([
    ['error', event({ type: 'error', error: { code: 'server_is_overloaded', message: 'busy' } }), {
      kind: 'server_overloaded', provider: 'openai-codex', status: 200, message: 'OpenAI Codex stream error: server_is_overloaded: busy',
    } satisfies LlmTransportFailure],
    ['response.failed', event({ type: 'response.failed', response: { status: 'failed', error: { code: 'server_is_overloaded', message: 'busy' } } }), {
      kind: 'server_overloaded', provider: 'openai-codex', status: 200, message: 'OpenAI Codex response failed: server_is_overloaded: busy',
    } satisfies LlmTransportFailure],
  ])('lets pre-completion %s supersede message and tool candidates and prevents rescue', async (_name, failureEvent, expected) => {
    await expectFailure(stream(message('candidate') + finalizedTool() + failureEvent + completion('resp_later')), expected);
  });

  it.each([
    [{ type: 'error', status: 408, error: { message: 'request timed out' } }, 'OpenAI Codex stream error'],
    [{ type: 'response.failed', response: { status: 'failed', error: { http_status: 408, message: 'request timed out' } } }, 'OpenAI Codex response failed'],
  ] as const)('classifies terminal %p on the opened stream without changing HTTP status', async (terminal, prefix) => {
    await expect(readOpenAICodexStream(stream(event(terminal)), 200)).rejects.toMatchObject({
      failure: { kind: 'server_transient', provider: 'openai-codex', status: 200, message: `${prefix}: request timed out` },
      diagnostics: { embeddedStatus: 408 },
    });
  });

  it('preserves Codex-owned message and normalized terminal evidence for a failed stream', async () => {
    const failureEvent = event({ type: 'error', status: 403, error: { code: 'content_filter', message: 'blocked by policy' } });
    const providerResponse = JSON.stringify({ type: 'error', status: 403, error: { code: 'content_filter', message: 'blocked by policy' } });
    await expectFailure(stream(failureEvent), {
      kind: 'content_policy',
      provider: 'openai-codex',
      status: 200,
      message: 'OpenAI Codex stream error: content_filter: blocked by policy',
      providerResponse,
    });
  });

  it.each([
    [undefined, 'OpenAI Codex stream error: content_filter'],
    ['bounded slot prose', 'OpenAI Codex stream error: content_filter: bounded slot prose'],
  ] as const)('uses only string detail from terminal message slots (%p)', async (message, expected) => {
    const providerResponse = JSON.stringify({
      type: 'error', message, privateOnly: 'event-private-fixture',
      error: { code: 'content_filter', message: { unselected: 'object-private-fixture' } },
    });
    const event = `data: ${providerResponse}\n\n`;
    await expectFailure(stream(event), {
      kind: 'content_policy', provider: 'openai-codex', status: 200,
      message: expected, providerResponse,
    });
    await expect(readOpenAICodexStream(stream(event), 200, undefined, undefined, true))
      .rejects.toMatchObject({
        failure: { kind: 'content_policy', providerResponse: '',
          message: 'OpenAI Codex stream error (provider diagnostics omitted for image input).' },
      });
  });

  it.each([
    ['malformed JSON', 'data: {bad}\n\n'],
    ['classified failure', event({ type: 'error', error: { code: 'server_is_overloaded', message: 'late' } })],
  ])('does not consume post-terminal %s already framed in one chunk', async (_name, suffix) => {
    await expect(readOpenAICodexStream(stream(message('done') + completion() + suffix), 200))
      .resolves.toEqual({ kind: 'message', content: 'done' });
  });

  it('does not request another physical chunk after valid completion and releases the reader lock', async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        if (pulls === 1) controller.enqueue(encoder.encode(message('done') + completion()));
        else controller.enqueue(encoder.encode(event({ type: 'error', error: { code: 'server_error', message: 'late' } })));
      },
    }, { highWaterMark: 0 });

    await expect(readOpenAICodexStream(body, 200)).resolves.toEqual({ kind: 'message', content: 'done' });
    expect(pulls).toBe(1);
    expect(body.locked).toBe(false);
  });

  it.each([
    ['missing item', { type: 'response.output_item.done' }],
    ['null item', { type: 'response.output_item.done', item: null }],
    ['array item', { type: 'response.output_item.done', item: [] }],
    ['non-assistant message', { type: 'response.output_item.done', item: { type: 'message', role: 'user', content: [] } }],
    ['non-array message content', { type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: 'text' } }],
    ['non-string output text', { type: 'response.output_item.done', item: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 7 }] } }],
  ])('fails fast for completed-message shape: %s', async (_name, malformedEvent) => {
    await expectParseError(stream(event(malformedEvent) + completion()));
  });

  it('fails fast for a non-string output text delta', async () => {
    await expectParseError(stream(event({ type: 'response.output_text.delta', delta: 7 }) + completion()));
  });

  it('fails malformed normalized multiline JSON instead of skipping it', async () => {
    await expectParseError(stream('event: ignored\r\ndata: {"type":\r\ndata: bad}\r\n\r\n' + completion()));
  });

  it('fails empty event data as malformed JSON instead of skipping it', async () => {
    await expectParseError(stream('data:\n\n' + message('must not rescue') + completion()));
  });
});
