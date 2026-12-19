import { afterEach, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { internalCompactionSummarySessionId, providerExchangeLogId } from '../../src/contracts/provider-exchange-log.js';
import type { ProviderExchangePayload } from '../../src/contracts/provider-exchange.js';
import { projectProviderExchange } from '../../src/agents/provider-exchange-outbound.js';
import { projectProviderExchangeForPublication } from '../../src/agents/provider-exchange-projection.js';

const readChunk = jest.fn((fd: number, buffer: Buffer, offset: number, length: number, position: number) =>
  fs.readSync(fd, buffer, offset, length, position));
const readWhole = jest.fn((path: string) => fs.readFileSync(path));
const stat = jest.fn((fd: number) => fs.fstatSync(fd));
const close = jest.fn(fs.closeSync);
jest.unstable_mockModule('node:fs', () => ({
  ...fs, readSync: readChunk, readFileSync: readWhole, fstatSync: stat, closeSync: close,
}));
const { serializeGrowingEnvelope } = await import('../../src/persistence/growing-file.js');
const { appLogFile, providerExchangeFile } = await import('../../src/persistence/layout.js');
const { appendAppLogEntry, readAppLogEntries } = await import('../../src/persistence/app-log.js');
const { appendProviderExchangeEntry, readLatestProviderExchangePayload, readProviderExchangeEntries } =
  await import('../../src/persistence/provider-exchange-log.js');

const roots: string[] = [];
const owner = 'agent:planner:project' as const;
const first = '2026-07-22T00:00:00.000Z';
const later = '2026-07-22T00:00:01.000Z';
afterEach(() => {
  jest.clearAllMocks();
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function project(initialized = true): string {
  const root = mkdtempSync(join(tmpdir(), 'saivage-evidence-'));
  roots.push(root);
  if (initialized) mkdirSync(dirname(providerExchangeFile(root, owner)), { recursive: true });
  return root;
}
function row(sessionId: string, model: string, timestamp = first, attemptIndex = 0, sourceInputId = model) {
  const payload: ProviderExchangePayload = {
    contract_id: 'test.v1', contract_name: 'test', transport: 'generic', provider: 'test', model,
    source_input_id: sourceInputId, attempt_index: attemptIndex, request_params: {}, started_at: timestamp,
    completed_at: timestamp, status: 'ok', terminal_tool_fired: null, assistant_output_ids: [],
  };
  return { type: 'provider_exchange' as const, data: { session_id: sessionId, source_input_id: sourceInputId, attempt_index: attemptIndex, timestamp, payload } };
}
function publish(root: string, sessionId: string, model: string, timestamp = first, attemptIndex = 0, sourceInputId = model): void {
  appendProviderExchangeEntry(root, owner, row(sessionId, model, timestamp, attemptIndex, sourceInputId));
}

describe('real clean append tail reads', () => {
  const chunk = 64 * 1024;
  it('reads only the last envelope plus at most one chunk, even across LF and UTF-8 boundaries', () => {
    const root = project();
    const path = providerExchangeFile(root, owner);
    const history = Buffer.concat(Array.from({ length: 2048 }, (_, i) =>
      serializeGrowingEnvelope([row(owner, 'history', first, i)])));
    const line = (model: string) => serializeGrowingEnvelope([row(owner, model, first, 0, 'tail')]);
    // Put the previous LF immediately before a chunk, then split a four-byte character.
    const suffix = line('🌍').length - line('🌍').indexOf('🌍');
    for (const tail of [
      line('x'.repeat(chunk - line('').length)),
      line('x'.repeat(chunk) + '🌍' + 'y'.repeat(chunk - suffix + 2)),
    ]) {
      const before = Buffer.concat([history, tail]);
      writeFileSync(path, before);
      readChunk.mockClear();
      readChunk.mockImplementationOnce((fd, buffer, offset, _length, position) =>
        fs.readSync(fd, buffer, offset, 7, position));
      publish(root, owner, 'next');
      expect(readWhole).not.toHaveBeenCalled();
      const total = readChunk.mock.results.reduce((sum, result) => sum + Number(result.value), 0);
      expect(total).toBeGreaterThan(tail.length);
      expect(total).toBeLessThanOrEqual(tail.length + chunk);
      expect(readChunk.mock.calls[1]![4]).toBe(before.length - chunk + 7);
      expect(readFileSync(path).equals(Buffer.concat([before, serializeGrowingEnvelope([row(owner, 'next')])]))).toBe(true);
    }
  });

  it('also bounds real app-log appends over long histories', () => {
    const root = project();
    const path = appLogFile(root);
    mkdirSync(dirname(path), { recursive: true });
    const event = (id: string) => ({ type: 'event' as const, data: {
      id, kind: 'runtime_diagnostic' as const, timestamp: first, error_message: id,
    } });
    const history = Buffer.concat(Array.from({ length: 4096 }, (_, i) => serializeGrowingEnvelope([event(String(i))])));
    writeFileSync(path, history);
    appendAppLogEntry(root, 'event', () => event('next'));
    expect(readWhole).not.toHaveBeenCalled();
    expect(readChunk).toHaveBeenCalledTimes(1);
    expect(readChunk.mock.calls[0]!.slice(3)).toEqual([chunk, history.length - chunk]);
    expect(readFileSync(path).equals(Buffer.concat([history, serializeGrowingEnvelope([event('next')])]))).toBe(true);
  });

  it.each(['size', 'zero', 'read', 'close', 'torn read'])('fails before publication on %s failure', fault => {
    const root = project();
    const path = providerExchangeFile(root, owner);
    const before = Buffer.concat([serializeGrowingEnvelope([row(owner, 'first')]), Buffer.from(fault === 'torn read' ? 'partial' : '')]);
    writeFileSync(path, before);
    const missing = Object.assign(new Error('unexpected missing'), { code: 'ENOENT' });
    if (fault === 'size') stat.mockImplementationOnce(fd => Object.assign(fs.fstatSync(fd), { size: Number.MAX_SAFE_INTEGER + 1 }));
    if (fault === 'zero') readChunk.mockReturnValueOnce(0);
    if (fault === 'read') readChunk.mockImplementationOnce(() => { throw missing; });
    if (fault === 'close') close.mockImplementationOnce(fd => { fs.closeSync(fd); throw missing; });
    if (fault === 'torn read') readWhole.mockImplementationOnce(() => { throw missing; });
    expect(() => publish(root, owner, 'next')).toThrow(fault === 'size' ? /invalid size/ : fault === 'zero' ? /no progress/ : missing);
    expect(close).toHaveBeenCalledTimes(1);
    expect(readFileSync(path)).toEqual(before);
  });
});

describe('strict selected provider evidence', () => {
  it('preserves minute precision and integral usage outside the safe-counter range', () => {
    const root = project();
    const entry = row(owner, 'usage', '2024-02-29T23:59Z');
    entry.data.payload.token_usage = { total_tokens: 2 ** 53 };
    appendProviderExchangeEntry(root, owner, entry);
    const path = providerExchangeFile(root, owner);
    const bytes = readFileSync(path);
    expect(readLatestProviderExchangePayload(root, owner)).toStrictEqual(entry.data.payload);
    expect(readFileSync(path)).toEqual(bytes);
    for (const invalid of ['2023-02-29T23:59Z', '2024-02-29T23:59+01:00']) {
      expect(() => publish(root, owner, 'bad', invalid)).toThrow();
      expect(readFileSync(path)).toEqual(bytes);
    }
  });
  it.each(['generic', 'codex', 'openai-responses'] as const)('retains unchanged strict %s transport metadata under shared envelope v2', transport => {
    const root = project();
    const request_params = { endpoint: 'https://example.test/v1/request', method: 'POST', stream: true, offered_tools_count: 2,
      ...(transport === 'generic' ? { temperature: 0.2, max_tokens: 1000 } : transport === 'openai-responses' ? { max_output_tokens: 1000, include: ['reasoning.encrypted_content'], store: false, reasoning_keys: ['effort'] } : {}) };
    const attempt = { ...row(owner, 'metadata').data.payload, transport, request_params, status: 'ok' as const };
    const payload = projectProviderExchangeForPublication(attempt, { assistantOutputIds: [], terminalConversationOutputId: null });
    const entry = row(owner, 'metadata');
    appendProviderExchangeEntry(root, owner, { ...entry, data: { ...entry.data, payload } });
    const envelope = JSON.parse(readFileSync(providerExchangeFile(root, owner), 'utf8'));
    expect(envelope).toMatchObject({ version: 2, type: 'rows' });
    const retained = readLatestProviderExchangePayload(root, owner)!;
    expect(projectProviderExchange(retained).request_params).toEqual(request_params);
    expect(() => projectProviderExchangeForPublication({ ...attempt, request_params: { ...request_params, record_fact: 'not transport metadata' } }, { assistantOutputIds: [], terminalConversationOutputId: null })).toThrow();
    expect(() => projectProviderExchange({ ...retained, request_params: { ...request_params, record_fact: 'not transport metadata' } })).toThrow();
  });
  it('retains partial/zero usage and summary facts without replacing latest primary', () => {
    const root = project();
    const primary = row(owner, 'primary');
    Object.assign(primary.data.payload, { token_usage: { cached_input_tokens: 0, reasoning_output_tokens: 5 } });
    appendProviderExchangeEntry(root, owner, primary);
    const summary = row(internalCompactionSummarySessionId(owner), 'summary', later);
    Object.assign(summary.data.payload, { token_usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110, cached_input_tokens: 40, reasoning_output_tokens: 5 } });
    appendProviderExchangeEntry(root, owner, summary);
    expect(readProviderExchangeEntries(root, owner)[1]!.data.payload).toEqual(summary.data.payload);
    expect(readLatestProviderExchangePayload(root, owner)).toEqual(primary.data.payload);
  });
  it.each([{ cached_input_tokens: -1 }, { reasoning_output_tokens: 0.5 }, { vendor_tokens: 1 }])('rejects malformed complete durable usage without rewriting %#', usage => {
    const root = project(); const entry = row(owner, 'bad');
    Object.assign(entry.data.payload, { token_usage: usage });
    const bytes = serializeGrowingEnvelope([entry]); const path = providerExchangeFile(root, owner);
    writeFileSync(path, bytes);
    expect(() => readProviderExchangeEntries(root, owner)).toThrow();
    expect(readFileSync(path)).toEqual(bytes);
  });
  it('truncates a valid torn prefix at read and append use, including interrupted multibyte bytes', () => {
    const root = project(); publish(root, owner, 'first'); const path = providerExchangeFile(root, owner); const prefix = readFileSync(path);
    writeFileSync(path, Buffer.concat([prefix, Buffer.from([0xe2, 0x82])]));
    expect(readLatestProviderExchangePayload(root, owner)?.model).toBe('first'); expect(readFileSync(path)).toEqual(prefix);
    writeFileSync(path, Buffer.concat([prefix, Buffer.from('suffix')]));
    jest.clearAllMocks();
    publish(root, owner, 'second', later);
    expect(readWhole.mock.calls).toEqual([[path]]);
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(readWhole.mock.invocationCallOrder[0]!);
    expect(readChunk).toHaveBeenCalledTimes(1);
    expect(readProviderExchangeEntries(root, owner)).toHaveLength(2);
  });

  it.each(['duplicate', 'owner'] as const)('retains a semantically invalid %s prefix and its torn suffix at both uses', (fault) => {
    const root = project(); publish(root, owner, 'first'); const path = providerExchangeFile(root, owner);
    const invalid = row(fault === 'owner' ? 'agent:reviewer:project' : owner, 'first');
    writeFileSync(path, Buffer.concat([readFileSync(path), serializeGrowingEnvelope([invalid]), Buffer.from('suffix')])); const before = readFileSync(path);
    expect(() => readProviderExchangeEntries(root, owner)).toThrow();
    expect(() => publish(root, owner, 'later')).toThrow(); expect(readFileSync(path)).toEqual(before);
  });
  it('treats only missing exact evidence as empty; publication requires an existing owner', () => {
    const root = project();
    expect(readLatestProviderExchangePayload(root, owner)).toBeNull();
    publish(root, owner, 'first');
    publish(root, owner, 'second', later);
    expect(readProviderExchangeEntries(root, owner)).toHaveLength(2);
    const missing = project(false);
    expect(() => publish(missing, owner, 'failed')).toThrow();
    expect(existsSync(dirname(providerExchangeFile(missing, owner)))).toBe(false);
    expect(readLatestProviderExchangePayload(missing, owner)).toBeNull();
  });

  it('selects greatest timestamp, then attempt; ties retain first physical row and summaries never compete', () => {
    const root = project();
    publish(root, owner, 'old-high', first, 9);
    publish(root, owner, 'latest', later, 1);
    publish(root, owner, 'tie', later, 1);
    publish(root, internalCompactionSummarySessionId(owner), 'summary', later, 50);
    expect(readLatestProviderExchangePayload(root, owner)?.model).toBe('latest');
  });

  it('preserves multiply-linked v2 errors beside new null and terminal links, validating identity across the full stream', () => {
    const root = project();
    const path = providerExchangeFile(root, owner);
    function failure(input: string, index: number, link: string | null, session: string = owner) {
      const entry = row(session, 'model', input === 'old' ? first : later, index, input);
      const { assistant_output_ids, ...common } = entry.data.payload;
      const payload: ProviderExchangePayload = {
        ...common, status: 'error', terminal_conversation_output_id: link,
        error: { name: 'Unavailable', message: 'not ready' },
      };
      return { ...entry, data: { ...entry.data, payload } };
    }
    const retained = [failure('old', 0, 'old-output'), failure('old', 1, 'old-output')];
    const prefix = Buffer.from(retained.map(entry =>
      JSON.stringify({ version: 2, type: 'rows', rows: [entry] }) + '\n').join(''));
    writeFileSync(path, prefix);
    const intermediate = failure('current', 0, null);
    const summary = failure('current', 0, null, internalCompactionSummarySessionId(owner));
    const terminal = failure('current', 1, 'new-output');
    const tie = failure('another', 1, null);
    const added = [intermediate, summary, terminal, tie];
    for (const entry of added) {
      appendProviderExchangeEntry(root, owner, entry);
      expect(readLatestProviderExchangePayload(root, owner)).toEqual(
        entry === intermediate || entry === summary ? intermediate.data.payload : terminal.data.payload,
      );
    }
    expect(readProviderExchangeEntries(root, owner)).toEqual([...retained, ...added]);
    expect(readFileSync(path)).toEqual(Buffer.concat([prefix, ...added.map(entry => serializeGrowingEnvelope([entry]))]));
    appendProviderExchangeEntry(root, owner, failure('old', 0, null));
    const duplicate = readFileSync(path);
    expect(() => readLatestProviderExchangePayload(root, owner)).toThrow(/duplicate logical id/);
    expect(() => readProviderExchangeEntries(root, owner)).toThrow(/duplicate logical id/);
    expect(readFileSync(path)).toEqual(duplicate);
  });

  it('returns no ordinary latest for summary-only evidence and ignores unrelated sessions entirely', () => {
    const root = project();
    publish(root, internalCompactionSummarySessionId(owner), 'summary', later);
    expect(readLatestProviderExchangePayload(root, owner)).toBeNull();
    const unrelated = providerExchangeFile(root, 'agent:reviewer:project');
    mkdirSync(dirname(unrelated), { recursive: true });
    writeFileSync(unrelated, '{malformed}\n');
    publish(root, owner, 'early-target', first);
    publish(root, internalCompactionSummarySessionId(owner), 'late-summary', later);
    expect(readLatestProviderExchangePayload(root, owner)?.model).toBe('early-target');
  });

  it('does not certify logical IDs across distinct physical streams', () => {
    const root = project();
    const evidence = row(owner, 'exchange');
    publish(root, owner, 'exchange');
    const duplicateAcrossFiles = providerExchangeLogId(evidence.data);
    appendAppLogEntry(root, 'event', () => ({ type: 'event', data: { id: duplicateAcrossFiles, kind: 'runtime_diagnostic', timestamp: first, error_message: 'separate lane' } }));
    expect(readAppLogEntries(root, 'event')).toHaveLength(1);
    expect(readProviderExchangeEntries(root, owner)).toHaveLength(1);
  });

  it('validates the full selected file including early corruption, wrong owner/hash and duplicate identity without mutation', () => {
    for (const invalid of [row('agent:reviewer:project', 'wrong'), row(internalCompactionSummarySessionId('agent:reviewer:project'), 'wrong-summary')]) {
      const root = project();
      const path = providerExchangeFile(root, owner);
      writeFileSync(path, serializeGrowingEnvelope([invalid]));
      const before = readFileSync(path);
      expect(() => readLatestProviderExchangePayload(root, owner)).toThrow();
      expect(readFileSync(path)).toEqual(before);
    }
    const root = project();
    publish(root, owner, 'duplicate');
    publish(root, owner, 'duplicate');
    expect(() => readProviderExchangeEntries(root, owner)).toThrow(/duplicate logical id/);
    const path = providerExchangeFile(root, owner);
    writeFileSync(path, Buffer.from('{"version":2,"type":"rows","rows":[{"type":"event","data":{}}]}\n'));
    expect(() => readProviderExchangeEntries(root, owner)).toThrow(/malformed/);
    for (const bytes of [Buffer.alloc(0), Buffer.from('partial'), Buffer.from('{"version":2,"type":"rows","rows":[{}]}\n'), Buffer.from([0xff, 0x0a])]) {
      writeFileSync(path, bytes);
      expect(() => readProviderExchangeEntries(root, owner)).toThrow();
      expect(readFileSync(path)).toEqual(bytes);
    }
    writeFileSync(path, Buffer.concat([Buffer.from('{broken}\n'), ...Array.from({ length: 40 }, () => serializeGrowingEnvelope([row(owner, 'ok')]))]));
    expect(() => readProviderExchangeEntries(root, owner)).toThrow(/malformed/);
  });
});
