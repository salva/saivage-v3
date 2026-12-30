import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readFileSync,
  readSync,
  writeSync,
} from 'node:fs';
import { z } from 'zod';

import { PublicationOutcomeUnknownError } from '../contracts/index.js';
import { writeAllExact } from './write-all-exact.js';

export interface GrowingFileIo {
  open: typeof openSync;
  write: typeof writeSync;
  fsync: typeof fsyncSync;
  close: typeof closeSync;
}
export interface GrowingFileTruncationIo {
  open: typeof openSync;
  ftruncate: typeof ftruncateSync;
  fsync: typeof fsyncSync;
  close: typeof closeSync;
}
export interface CanonicalReadInstrumentation {
  readonly onRead: (path: string) => void;
  readonly onBytes?: (path: string, bytes: Buffer | null) => void;
}
const growingFileIo: GrowingFileIo = {
  open: openSync,
  write: writeSync,
  fsync: fsyncSync,
  close: closeSync,
};
const growingFileTruncationIo: GrowingFileTruncationIo = {
  open: openSync,
  ftruncate: ftruncateSync,
  fsync: fsyncSync,
  close: closeSync,
};

const envelopeSchema = z
  .object({
    version: z.literal(2),
    type: z.literal('rows'),
    rows: z.array(z.unknown()).min(1),
  })
  .strict();

export function serializeGrowingEnvelope<Row>(rows: readonly Row[]): Buffer {
  if (!rows.length) throw new Error('Growing envelope requires at least one row.');
  return Buffer.from(`${JSON.stringify({ version: 2, type: 'rows', rows })}\n`);
}

function parseEnvelopeLine<Row>(
  path: string,
  lineLabel: string,
  line: string,
  rowSchema: z.ZodType<Row>,
): Row[] {
  if (line.length === 0) throw new Error(`Growing file '${path}' ${lineLabel} is empty.`);
  try {
    const envelope = envelopeSchema.parse(JSON.parse(line));
    return envelope.rows.map((row) => rowSchema.parse(row));
  } catch (error) {
    throw new Error(
      `Growing file '${path}' ${lineLabel} is malformed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

function parseGrowingFile<Row>(path: string, bytes: Buffer, rowSchema: z.ZodType<Row>): Row[] {
  if (bytes.byteLength === 0) throw new Error(`Growing file '${path}' is empty.`);
  if (bytes.at(-1) !== 0x0a)
    throw new Error(`Growing file '${path}' has an incomplete final envelope.`);
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw new Error(
      `Growing file '${path}' is malformed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const lines = content.split('\n');
  lines.pop();
  return lines.flatMap((line, index) =>
    parseEnvelopeLine(path, `envelope ${index + 1}`, line, rowSchema),
  );
}

export function readCanonicalBytes(
  path: string,
  instrumentation?: CanonicalReadInstrumentation,
): Buffer {
  instrumentation?.onRead(path);
  try {
    const bytes = readFileSync(path);
    instrumentation?.onBytes?.(path, bytes);
    return bytes;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') instrumentation?.onBytes?.(path, null);
    throw error;
  }
}

export function readCanonicalBytesOrMissing(
  path: string,
  instrumentation?: CanonicalReadInstrumentation,
): Buffer | null {
  instrumentation?.onRead(path);
  try {
    const bytes = readFileSync(path);
    instrumentation?.onBytes?.(path, bytes);
    return bytes;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      instrumentation?.onBytes?.(path, null);
      return null;
    }
    throw error;
  }
}

/** Pure owner validation: no descriptor, truncation, or other publication. */
export function inspectGrowingFile<T>(
  path: string,
  bytes: Buffer,
  validate: (bytes: Buffer) => T,
): { readonly projection: T; readonly retainedLength: number; readonly tornSuffixLength: number } {
  if (bytes.byteLength === 0) throw new Error(`Growing file '${path}' is empty.`);
  if (bytes.at(-1) === 0x0a)
    return { projection: validate(bytes), retainedLength: bytes.length, tornSuffixLength: 0 };
  const newline = bytes.lastIndexOf(0x0a);
  if (newline < 0)
    throw new Error(
      `Growing file '${path}' has no complete prefix before its unterminated suffix.`,
    );
  const length = newline + 1;
  const projection = validate(bytes.subarray(0, length));
  return { projection, retainedLength: length, tornSuffixLength: bytes.length - length };
}

/** Exact owner effect, called only after retained-prefix validation and effect admission. */
export function truncateGrowingFile(
  path: string,
  length: number,
  io: GrowingFileTruncationIo = growingFileTruncationIo,
): void {
  const descriptor = io.open(path, constants.O_RDWR);
  try {
    io.ftruncate(descriptor, length);
    io.fsync(descriptor);
    io.close(descriptor);
  } catch (error) {
    throw new PublicationOutcomeUnknownError(error);
  }
}

// Ordinary consumption retains its existing automatic torn-tail behavior.
export function consumeGrowingFile<T>(
  path: string,
  bytes: Buffer,
  validate: (bytes: Buffer) => T,
  io: GrowingFileTruncationIo = growingFileTruncationIo,
): T {
  const inspected = inspectGrowingFile(path, bytes, validate);
  if (inspected.tornSuffixLength !== 0) truncateGrowingFile(path, inspected.retainedLength, io);
  return inspected.projection;
}

export function consumeGrowingRows<Row, T>(
  path: string,
  bytes: Buffer,
  rowSchema: z.ZodType<Row>,
  validate: (rows: Row[]) => T,
): T {
  return consumeGrowingFile(path, bytes, (prefix) =>
    validate(parseGrowingFile(path, prefix, rowSchema)),
  );
}

type FinalEnvelope = { readonly bytes: Buffer; readonly startsAtByteZero: boolean };

// A null tail requires full retained-prefix validation before any truncation.
function readFinalEnvelope(path: string, fd: number): FinalEnvelope | null {
  const { size } = fstatSync(fd);
  if (!Number.isSafeInteger(size) || size < 0)
    throw new Error(`Growing file '${path}' has invalid size.`);
  if (size === 0) throw new Error(`Growing file '${path}' is empty.`);

  const parts: Buffer[] = [];
  let end = size;
  while (end > 0) {
    const start = Math.max(0, end - 64 * 1024);
    const chunk = Buffer.allocUnsafe(end - start);
    let offset = 0;
    while (offset < chunk.length) {
      const count = readSync(fd, chunk, offset, chunk.length - offset, start + offset);
      if (count === 0) throw new Error(`Growing file '${path}' tail read made no progress.`);
      offset += count;
    }
    if (end === size && chunk.at(-1) !== 0x0a) return null;
    const content = end === size ? chunk.subarray(0, -1) : chunk;
    const newline = content.lastIndexOf(0x0a);
    parts.push(content.subarray(newline + 1));
    if (newline !== -1) break;
    end = start;
  }
  const bytes = Buffer.concat(parts.reverse());
  return { bytes, startsAtByteZero: bytes.length === size - 1 };
}

export function admitGrowingFileTail<Row>(
  path: string,
  rowSchema: z.ZodType<Row>,
  validate: (rows: Row[]) => void,
): void {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  let tail: FinalEnvelope | null;
  try {
    tail = readFinalEnvelope(path, fd);
  } finally {
    closeSync(fd);
  }
  if (tail === null) {
    consumeGrowingRows(path, readCanonicalBytes(path), rowSchema, validate);
    return;
  }
  let line: string;
  try {
    line = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: !tail.startsAtByteZero,
    }).decode(tail.bytes);
  } catch (error) {
    throw new Error(`Growing file '${path}' final envelope is malformed.`, { cause: error });
  }
  parseEnvelopeLine(path, 'final envelope', line, rowSchema);
}

type AppendEnvelopeResult = { readonly kind: 'appended' } | { readonly kind: 'missing' };

export function appendEnvelope(
  target: string,
  bytes: Buffer,
  io: GrowingFileIo = growingFileIo,
): AppendEnvelopeResult {
  let fd: number;
  try {
    fd = io.open(target, constants.O_WRONLY | constants.O_APPEND);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    throw error;
  }

  try {
    writeAllExact(fd, bytes, io.write, () => new Error('zero progress'));
    io.fsync(fd);
    io.close(fd);
  } catch (error) {
    throw new PublicationOutcomeUnknownError(error);
  }
  return { kind: 'appended' };
}

export function appendRequiredEnvelope(target: string, bytes: Buffer, io?: GrowingFileIo): void {
  if (appendEnvelope(target, bytes, io).kind === 'missing')
    throw new Error(`Growing stream '${target}' is missing for append.`);
}
