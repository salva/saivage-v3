import { describe, expect, it, jest } from '@jest/globals';
import { constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PublicationOutcomeUnknownError } from '../../src/contracts/publication-outcome.js';
import { appendEnvelope, type GrowingFileIo } from '../../src/persistence/growing-file.js';
import { replaceFile, type ReplacementFileIo } from '../../src/persistence/replace-file.js';
import { appendProcessOutputChunk, type ProcessOutputIo } from '../../src/runtime/process-runner.js';
import { acquireRuntimeLifecycleLock, type RuntimeLockPublicationIo } from '../../src/runtime/lock.js';

const regular = { isFile: () => true } as never;
const failure = new Error('injected failure');
const writeFailure = Object.assign(new Error('write failed'), { code: 'EIO' });
const noSpaceFailure = Object.assign(new Error('no space for write'), { code: 'ENOSPC' });

it('preserves notice publication uncertainty without forwarding syscall details or attempting another effect', () => jest.isolateModulesAsync(async () => {
  const { PublicationOutcomeUnknownError } = await import('../../src/contracts/publication-outcome.js');
  const trace: string[] = [];
  const position = {
    format_version: 1, kind: 'notice-cursor', session_id: 'agent:planner:project',
    sequence: 1, notice_id: '11111111-1111-4111-8111-111111111111',
  } as const;
  const line = JSON.stringify({ version: 1, type: 'project-notices', rows: [{
    id: position.notice_id, kind: 'broadcast', body: 'first', created_at: '2026-01-01T00:00:00.000Z',
  }] }) + '\n';
  let bytes: Buffer | null = null;
  const uncertain = (effect: string): never => {
    trace.push(effect);
    throw new PublicationOutcomeUnknownError(new Error('synthetic private detail'));
  };
  const growing = await import('../../src/persistence/growing-file.js');
  const replacement = await import('../../src/persistence/replace-file.js');
  jest.unstable_mockModule('../../src/persistence/growing-file.js', () => ({
    ...growing,
    readCanonicalBytesOrMissing: () => { trace.push('read'); return bytes; },
    appendRequiredEnvelope: () => uncertain('append'),
    consumeGrowingFile: (path: string, value: Buffer, validate: (prefix: Buffer) => unknown) =>
      growing.consumeGrowingFile(path, value, validate, {
        open: () => 1,
        ftruncate: () => { trace.push('truncate'); throw failure; },
        fsync: () => trace.push('fsync'), close: () => trace.push('close'),
      }),
  }));
  jest.unstable_mockModule('../../src/persistence/replace-file.js', () => ({
    ...replacement,
    publishFreshFile: () => uncertain('first'),
    replaceFile: () => uncertain('cursor'),
  }));
  const notices = await import('../../src/persistence/project-notices.js');
  function check(run: () => unknown, expected: string[]) {
    trace.length = 0;
    let thrown: unknown;
    try { run(); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(PublicationOutcomeUnknownError);
    expect((thrown as Error).cause).toBeUndefined();
    expect(trace).toEqual(expected);
  }
  check(() => notices.publishProjectBroadcast('/synthetic', 'test'), ['read', 'first']);
  bytes = Buffer.from(line);
  check(() => notices.publishProjectBroadcast('/synthetic', 'test'), ['read', 'append']);
  check(() => notices.publishProjectNoticeCursor('/synthetic', position), ['cursor']);
  bytes = Buffer.from(line + 'torn');
  check(() => notices.selectProjectNotices('/synthetic', position.session_id), ['read', 'truncate']);
}));


function replacementIo(failAt?: string, trace: string[] = []): ReplacementFileIo {
  let opens = 0;
  const operation = (name: string): void => { trace.push(name); if (name === failAt) throw failure; };
  return {
    open: ((_path: string, _flags: number) => { opens += 1; operation(opens === 1 ? 'temp-open' : 'parent-open'); return opens; }) as never,
    write: ((_fd: number, _bytes: Uint8Array, _offset: number, length: number) => { operation('temp-write'); return length; }) as never,
    fsync(fd: number) { operation(fd === 1 ? 'temp-fsync' : 'parent-fsync'); },
    close(fd: number) { operation(fd === 1 ? 'temp-close' : 'parent-close'); },
    rename() { operation('rename'); },
  };
}

describe('publication syscall boundaries', () => {
  it('advances replacement short-write suffixes without repeating offset zero', () => {
    const calls: Array<[number, number]> = [];
    let writes = 0;
    const io: ReplacementFileIo = {
      open: (() => writes === -1 ? 9 : 8) as never,
      write: ((_fd: number, _bytes: Uint8Array, offset: number, length: number) => {
        calls.push([offset, length]);
        writes += 1;
        return writes === 1 ? 2 : length;
      }) as never,
      fsync() {}, close() {}, rename() {},
    };
    replaceFile('/owner/state', Buffer.from('abcd'), () => '11111111-1111-4111-8111-111111111111', io);
    expect(calls).toEqual([[0, 4], [2, 2]]);
  });

  it.each(['temp-open', 'temp-write', 'temp-fsync', 'temp-close'] as const)('keeps replacement %s failure direct and stops immediately', (stage) => {
    const trace: string[] = [];
    expect(() => replaceFile('/owner/state', Buffer.from('x'), () => '11111111-1111-4111-8111-111111111111', replacementIo(stage, trace))).toThrow(failure);
    expect(trace.at(-1)).toBe(stage);
    expect(trace.filter((entry) => entry === stage)).toHaveLength(1);
  });

  it.each(['rename', 'parent-open', 'parent-fsync', 'parent-close'] as const)('types replacement %s failure and performs nothing later', (stage) => {
    const trace: string[] = [];
    expect(() => replaceFile('/owner/state', Buffer.alloc(0), () => '11111111-1111-4111-8111-111111111111', replacementIo(stage, trace))).toThrow(PublicationOutcomeUnknownError);
    expect(trace.at(-1)).toBe(stage);
    expect(trace.filter((entry) => entry === stage)).toHaveLength(1);
  });

  it('does not repeat a replacement write error or zero progress', () => {
    for (const result of [writeFailure, 0]) {
      let writes = 0;
      const io = replacementIo();
      io.write = (() => { writes += 1; if (result instanceof Error) throw result; return result; }) as never;
      expect(() => replaceFile('/owner/state', Buffer.from('x'), () => '11111111-1111-4111-8111-111111111111', io)).toThrow(result instanceof Error ? result : /no progress/);
      expect(writes).toBe(1);
    }
  });

  it('types an append write error after positive progress and performs no close', () => {
    const trace: string[] = [];
    let write = 0;
    const io: GrowingFileIo = {
      open() { trace.push('open'); return 7; },
      write: ((_fd: number, _bytes: Uint8Array, _offset: number, _length: number) => { trace.push('write'); write += 1; if (write === 1) return 1; throw noSpaceFailure; }) as never,
      fsync() { trace.push('fsync'); }, close() { trace.push('close'); },
    };
    let thrown: unknown;
    try { appendEnvelope('/owner/app.jsonl', Buffer.from('ab'), io); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(PublicationOutcomeUnknownError);
    expect((thrown as PublicationOutcomeUnknownError).cause).toBe(noSpaceFailure);
    expect(trace).toEqual(['open', 'write', 'write']);
  });

  it('keeps append acquisition failures direct without following operations', () => {
    const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
    expect(appendEnvelope('/owner/app.jsonl', Buffer.from('x'), { open() { throw missing; } } as never)).toEqual({ kind: 'missing' });
    const denied = new Error('denied');
    expect(() => appendEnvelope('/owner/app.jsonl', Buffer.from('x'), { open() { throw denied; } } as never)).toThrow(denied);
  });

  it.each(['write', 'fsync', 'close'] as const)('types append %s uncertainty with no following operation', (stage) => {
    const trace: string[] = [];
    const operation = (name: string): void => { trace.push(name); if (name === stage) throw failure; };
    const io: GrowingFileIo = { open() { trace.push('open'); return 1; }, write: ((_fd: number, _bytes: Uint8Array, _offset: number, length: number) => { operation('write'); return length; }) as never, fsync() { operation('fsync'); }, close() { operation('close'); } };
    expect(() => appendEnvelope('/owner/app.jsonl', Buffer.from('x'), io)).toThrow(PublicationOutcomeUnknownError);
    expect(trace.at(-1)).toBe(stage);
  });

  it('advances append short-write suffixes and does not repeat failures or zero progress', () => {
    const offsets: number[] = []; let writes = 0;
    const io: GrowingFileIo = { open() { return 1; }, write: ((_fd: number, _bytes: Uint8Array, offset: number, length: number) => { offsets.push(offset); writes += 1; return writes === 1 ? 1 : length; }) as never, fsync() {}, close() {} };
    expect(appendEnvelope('/owner/app.jsonl', Buffer.from('ab'), io)).toEqual({ kind: 'appended' });
    expect(offsets).toEqual([0, 1]);
    const failingIo = { ...io, write: (() => { throw writeFailure; }) as never };
    expect(() => appendEnvelope('/owner/app.jsonl', Buffer.from('x'), failingIo)).toThrow(PublicationOutcomeUnknownError);
    let zeroWrites = 0;
    expect(() => appendEnvelope('/owner/app.jsonl', Buffer.from('x'), { ...io, write: (() => { zeroWrites += 1; return 0; }) as never })).toThrow(PublicationOutcomeUnknownError);
    expect(zeroWrites).toBe(1);
  });

  it('keeps process-output ENOENT direct and types write uncertainty without close', () => {
    const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
    const missingIo: ProcessOutputIo = { open() { throw missing; }, stat() { return regular; }, write() { return 1; }, fsync() {}, close() {} } as never;
    expect(() => appendProcessOutputChunk('/owner/stdout.log', Buffer.from('x'), missingIo)).toThrow(missing);

    const trace: string[] = [];
    const writeFailure = new Error('unknown transfer');
    const failingIo: ProcessOutputIo = {
      open(_path: string, flags: number) { trace.push(`open:${flags}`); return 5; }, stat() { trace.push('stat'); return regular; },
      write() { trace.push('write'); throw writeFailure; }, fsync() { trace.push('fsync'); }, close() { trace.push('close'); },
    } as never;
    let thrown: unknown;
    try { appendProcessOutputChunk('/owner/stdout.log', Buffer.from('x'), failingIo); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(PublicationOutcomeUnknownError);
    expect((thrown as PublicationOutcomeUnknownError).cause).toBe(writeFailure);
    expect(trace).toEqual([`open:${constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK}`, 'stat', 'write']);
  });

  it('binds process-output admission, short writes, thrown errors, zero progress, fsync, and close', () => {
    const admissionTrace: string[] = [];
    const admission: ProcessOutputIo = { open() { return 1; }, stat() { admissionTrace.push('stat'); throw failure; }, write() { return 1; }, fsync() {}, close() { admissionTrace.push('close'); } } as never;
    expect(() => appendProcessOutputChunk('/owner/stdout.log', Buffer.from('x'), admission)).toThrow(failure);
    expect(admissionTrace).toEqual(['stat', 'close']);
    const offsets: number[] = []; let writes = 0;
    const short: ProcessOutputIo = { open() { return 1; }, stat() { return regular; }, write: ((_fd: number, _bytes: Uint8Array, offset: number, length: number) => { offsets.push(offset); writes += 1; return writes === 1 ? 1 : length; }) as never, fsync() {}, close() {} };
    appendProcessOutputChunk('/owner/stdout.log', Buffer.from('ab'), short);
    expect(offsets).toEqual([0, 1]);
    let zeroWrites = 0;
    expect(() => appendProcessOutputChunk('/owner/stdout.log', Buffer.from('x'), { ...short, write: (() => { zeroWrites += 1; return 0; }) as never })).toThrow(PublicationOutcomeUnknownError);
    expect(zeroWrites).toBe(1);
    for (const stage of ['write', 'fsync', 'close'] as const) {
      const trace: string[] = [];
      const operation = (name: string): void => { trace.push(name); if (name === stage) throw stage === 'write' ? writeFailure : failure; };
      const io: ProcessOutputIo = { open() { trace.push('open'); return 1; }, stat() { trace.push('stat'); return regular; }, write: ((_fd: number, _bytes: Uint8Array, _offset: number, length: number) => { operation('write'); return stage === 'write' ? 0 : length; }) as never, fsync() { operation('fsync'); }, close() { operation('close'); } };
      expect(() => appendProcessOutputChunk('/owner/stdout.log', Buffer.from('x'), io)).toThrow(PublicationOutcomeUnknownError);
      expect(trace.at(-1)).toBe(stage);
    }
  });

  it('binds lifecycle-lock suffix writes and parent durability without post-error operations', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-lock-syscalls-'));
    try {
      const trace: string[] = []; let writes = 0; let opens = 0;
      const io: RuntimeLockPublicationIo = { open: ((_path: string, _flags: number) => { opens += 1; trace.push(opens === 1 ? 'lock-open' : 'parent-open'); return opens; }) as never, write: ((_fd: number, _bytes: Uint8Array, offset: number, length: number) => { trace.push(`write:${offset}`); writes += 1; return writes === 1 ? 1 : length; }) as never, fsync(fd) { trace.push(fd === 1 ? 'file-fsync' : 'parent-fsync'); }, close(fd) { trace.push(fd === 1 ? 'file-close' : 'parent-close'); } };
      acquireRuntimeLifecycleLock({ projectRoot: root, mode: 'init', config: { readProcessStartIdentity: () => '1', publicationIo: io } });
      expect(trace.slice(0, 3)).toEqual(['lock-open', 'write:0', 'write:1']);
      expect(trace.slice(-3)).toEqual(['parent-open', 'parent-fsync', 'parent-close']);
      const laterTrace: string[] = [];
      let laterWrites = 0;
      const laterFailure: RuntimeLockPublicationIo = {
        open: ((_path: string, _flags: number) => { laterTrace.push('lock-open'); return 1; }) as never,
        write: ((_fd: number, _bytes: Uint8Array, offset: number, length: number) => { laterTrace.push(`write:${offset}`); laterWrites += 1; if (laterWrites === 1) return 1; throw noSpaceFailure; }) as never,
        fsync() { laterTrace.push('fsync'); },
        close() { laterTrace.push('close'); },
      };
      let laterThrown: unknown;
      try { acquireRuntimeLifecycleLock({ projectRoot: root, mode: 'init', config: { lockFilePath: join(root, 'lock-later-failure'), readProcessStartIdentity: () => '1', publicationIo: laterFailure } }); }
      catch (error) { laterThrown = error; }
      expect(laterThrown).toBeInstanceOf(PublicationOutcomeUnknownError);
      expect((laterThrown as PublicationOutcomeUnknownError).cause).toBe(noSpaceFailure);
      expect(laterTrace).toEqual(['lock-open', 'write:0', 'write:1']);
      for (const stage of ['write', 'file-fsync', 'file-close', 'parent-open', 'parent-fsync', 'parent-close'] as const) {
        const failedTrace: string[] = []; let failedOpens = 0;
        const failed: RuntimeLockPublicationIo = { open: ((_path: string, _flags: number) => { failedOpens += 1; const name = failedOpens === 1 ? 'lock-open' : 'parent-open'; failedTrace.push(name); if (name === stage) throw failure; return failedOpens; }) as never, write: ((_fd: number, _bytes: Uint8Array, _offset: number, length: number) => { failedTrace.push('write'); if (stage === 'write') throw writeFailure; return length; }) as never, fsync(fd) { const name = fd === 1 ? 'file-fsync' : 'parent-fsync'; failedTrace.push(name); if (name === stage) throw failure; }, close(fd) { const name = fd === 1 ? 'file-close' : 'parent-close'; failedTrace.push(name); if (name === stage) throw failure; } };
        expect(() => acquireRuntimeLifecycleLock({ projectRoot: root, mode: 'init', config: { lockFilePath: join(root, `lock-${stage}`), readProcessStartIdentity: () => '1', publicationIo: failed } })).toThrow(PublicationOutcomeUnknownError);
        expect(failedTrace.at(-1)).toBe(stage);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
