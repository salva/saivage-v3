import * as childProcess from 'node:child_process';
import {
  closeSync,
  createReadStream,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { z } from 'zod';
import type { CardAgentRecordMutationPort } from '../application/index.js';

import type { AgentName } from '../schemas/index.js';
import type { RecordSelectionObservation } from '../schemas/index.js';
import { observeRecordProjection } from '../persistence/index.js';
import { isBinarySample } from './analyst-tool-helpers.js';
import {
  displayPathForResolved,
  globToRegExp,
  hasParentPathSegment,
  isHiddenPath,
  isReplacementTempPath,
  isSelectedConfigPath,
  isWriteBlocked,
  listScopedPath,
  listVisibleDirectoryEntries,
  looksLikeSecretPath,
  parseScopedPathScheme,
  resolveContainedProjectPath,
  resolveScopedPath,
  resolveAgentReadPath,
  resolveLexicalImagePath,
  resolveWorkspaceUrlPath,
  visitScopedFiles,
  type VfsResolved,
} from '../workspace/index.js';
import type { CardService } from '../cards/store-api.js';
import type { CardNotification } from '../schemas/index.js';
import type { NotifyCardResult } from '../runtime/runtime-api.js';
import {
  buildScopedPathUrl,
  parseScopedPathUrl,
  globWorkspaceInputSchema,
  grepWorkspaceInputSchema,
  type readWorkspaceInputSchema,
  type resolveWorkspaceUrlInputSchema,
  settledSuccessBytes,
} from '../contracts/index.js';
import { ToolArgumentValidationError } from './invocation.js';
import { assertReachedObjectAuthority } from './direct-object-authority.js';
import {
  DISCOVERY_RESPONSE_MAX_BYTES,
  DiscoveryBudgetTooSmallError,
  packCollectionData,
  packTextSliceData,
  utf8ByteLength,
  type CollectionPage,
  type CollectionPosition,
  type TextSlice,
} from './response-packer.js';

const { spawnSync } = childProcess;

export const MAX_READ_FILE_BYTES = 10 * 1024 * 1024;
const READ_HEAD_SAMPLE_BYTES = 4096;
const LINE_READ_CHUNK_BYTES = 64 * 1024;
export const MAX_GREP_LINE_CHARS = 2000;
const GREP_HEAD_SAMPLE_BYTES = 1024;
const GREP_STREAM_CHUNK_BYTES = 64 * 1024;

export type WorkspaceContext = {
  authority?: import('./direct-object-authority.js').DirectObjectAuthority;
  recordMutations?: CardAgentRecordMutationPort;
  projectRoot: string;
  cardId?: string;
  agentName?: AgentName;
  store?: CardService;
  notifyCard?: (cardId: string, notification: CardNotification) => NotifyCardResult;
  onRecordWritten?: (name: string) => void;
  assertGlobalSourceWrite?: (absolutePath: string) => void;
};
export type WorkspaceContentContext = WorkspaceContext & { selectedConfigPath: string };

function isProtectedRawContent(
  ctx: WorkspaceContentContext,
  absolutePath: string,
  realPath?: string,
): boolean {
  return (
    isReplacementTempPath(absolutePath) ||
    (realPath !== undefined && isReplacementTempPath(realPath)) ||
    isSelectedConfigPath(absolutePath, ctx.selectedConfigPath, realPath)
  );
}

function rawContentUnavailable(): WorkspaceToolInputError {
  return toolInputError('Raw file content is unavailable.');
}
type ResolvedToolPath =
  | Exclude<VfsResolved, { kind: 'record' }>
  | Extract<VfsResolved, { kind: 'record'; recordKind: 'document' }>;
type WritableToolPath =
  | Extract<VfsResolved, { kind: 'cardwork' }>
  | (Omit<Extract<VfsResolved, { kind: 'project' | 'tmp' | 'system' | 'work' }>, 'kind'> & {
      kind: 'project' | 'tmp' | 'system';
    });
type ReadProjectParams = z.infer<typeof readWorkspaceInputSchema>;
type LinePosition = Extract<NonNullable<ReadProjectParams['position']>, { kind: 'lines' }>;

export class WorkspaceToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceToolInputError';
  }
}

function toolInputError(message: string): WorkspaceToolInputError {
  return new WorkspaceToolInputError(message);
}

function resolveProjectPath(
  projectRoot: string,
  path: string,
  label: string,
): { absolutePath: string; relativePath: string } {
  const resolved = resolveContainedProjectPath(projectRoot, path);
  if (!resolved.safe || !resolved.relativePath)
    throw toolInputError(resolved.reason ?? `${label} must resolve inside the project root.`);
  return { absolutePath: resolved.absolutePath, relativePath: resolved.relativePath };
}

function readFileHead(absolutePath: string, maxBytes: number): Buffer {
  const fd = openSync(absolutePath, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    const bytesRead = readSync(fd, buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

function readLineCandidate(absolutePath: string): Buffer {
  const fd = openSync(absolutePath, 'r');
  try {
    const chunks: Buffer[] = [];
    const limit = MAX_READ_FILE_BYTES + 1;
    let total = 0;
    while (total < limit) {
      const chunk = Buffer.allocUnsafe(Math.min(LINE_READ_CHUNK_BYTES, limit - total));
      let filled = 0;
      while (filled < chunk.length) {
        const count = readSync(fd, chunk, filled, chunk.length - filled, null);
        if (count === 0) {
          if (filled > 0) chunks.push(chunk.subarray(0, filled));
          return Buffer.concat(chunks, total + filled);
        }
        filled += count;
      }
      chunks.push(chunk);
      total += filled;
    }
    return Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}

function packReadLines(buffer: Buffer, path: string, range: LinePosition, cap: number): unknown {
  const position = range.page ?? { item_index: 0, item_byte_offset: 0 };
  const lf = 0x0a;
  const cr = 0x0d;
  let start = 0;
  let nextItemStart = 0;
  let total = 0;
  for (let line = 1; line <= range.end_line; line += 1) {
    if (line >= range.start_line) {
      if (total === position.item_index) nextItemStart = start;
      total += 1;
      if (line === range.end_line) break;
    }
    const end = buffer.indexOf(lf, start);
    if (end === -1) break;
    start = end + 1;
  }
  return packCollectionData({
    cap,
    total,
    position,
    item: (index) => {
      const start = nextItemStart;
      const newline = buffer.indexOf(lf, start);
      const end = newline === -1 ? buffer.length : newline;
      nextItemStart = end + 1;
      const textEnd = newline !== -1 && end > start && buffer[end - 1] === cr ? end - 1 : end;
      return { line: range.start_line + index, text: buffer.toString('utf8', start, textEnd) };
    },
    render: (lines) => ({ path, lines }),
  }).data;
}

function assertWritable(
  projectRoot: string,
  path: string,
): { absolutePath: string; relativePath: string } {
  assertNoSymlinkComponents(
    projectRoot,
    isAbsolute(path) ? resolve(path) : resolve(projectRoot, path),
  );
  const resolved = resolveProjectPath(projectRoot, path, 'write path');
  if (resolved.relativePath === '.' || resolved.relativePath.endsWith('/'))
    throw toolInputError('write requires a file path, not a directory.');
  if (resolved.relativePath === '.saivage' || resolved.relativePath.startsWith('.saivage/'))
    throw toolInputError('Cannot modify Saivage internal state directories.');
  if (isWriteBlocked(resolved.relativePath) || looksLikeSecretPath(resolved.absolutePath))
    throw toolInputError(
      `Write access to '${resolved.relativePath}' is blocked for security reasons.`,
    );
  try {
    if (lstatSync(resolved.absolutePath).isSymbolicLink())
      throw toolInputError(
        `Write access to symlink '${resolved.relativePath}' is blocked for security reasons.`,
      );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return resolved;
}

function assertNoSymlinkComponents(root: string, target: string): void {
  const rel = relative(resolve(root), resolve(target));
  if (rel === '') return;
  let current = resolve(root);
  for (const segment of rel.split(sep)) {
    current = join(current, segment);
    try {
      if (lstatSync(current).isSymbolicLink())
        throw toolInputError(
          `Write access to symlink '${relative(root, current).replace(/\\/g, '/')}' is blocked for security reasons.`,
        );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }
}

function isSaivageInternalDestination(projectRoot: string, destination: string): boolean {
  return isWithinDestination(resolve(projectRoot, '.saivage'), destination);
}

function isWithinDestination(root: string, destination: string): boolean {
  const fromInternalRoot = relative(root, destination);
  return (
    fromInternalRoot === '' ||
    (fromInternalRoot !== '..' &&
      !fromInternalRoot.startsWith(`..${sep}`) &&
      !isAbsolute(fromInternalRoot))
  );
}

function vfsCtx(ctx: WorkspaceContext, tool: string) {
  if (!ctx.authority) throw new Error('Workspace tools require bound direct-object authority.');
  if (!ctx.authority.tools.some(({ name }) => name === tool))
    throw new ToolArgumentValidationError(`Tool '${tool}' is not selected.`);
  return {
    projectRoot: ctx.projectRoot,
    records: ctx.store,
    agent: { cardId: ctx.cardId, agentName: ctx.agentName },
    fail: toolInputError,
    selection: { authority: ctx.authority, tool },
  };
}

function assertScopedWritable(
  ctx: WorkspaceContext,
  raw: string,
  resolved: VfsResolved,
): ResolvedToolPath {
  if (resolved.kind === 'record') {
    if (resolved.recordKind === 'directory')
      throw toolInputError('write requires a file path, not a directory.');
    return resolved;
  }
  if (resolved.kind === 'cardwork') return resolved;
  if (resolved.kind === 'project')
    assertNoSymlinkComponents(ctx.projectRoot, resolved.absolutePath);
  if (
    resolved.absolutePath === '/' ||
    raw.endsWith('/') ||
    (resolved.kind !== 'system' &&
      (resolved.relativePath === '.' || resolved.relativePath.endsWith('/')))
  )
    throw toolInputError('write requires a file path, not a directory.');
  if (
    resolved.kind !== 'tmp' &&
    isSaivageInternalDestination(ctx.projectRoot, resolved.absolutePath)
  )
    throw toolInputError('Cannot modify Saivage internal state directories.');
  if (isWriteBlocked(resolved.relativePath) || looksLikeSecretPath(resolved.absolutePath))
    throw toolInputError(
      `Write access to '${resolved.relativePath}' is blocked for security reasons.`,
    );
  if (resolved.kind === 'system') {
    const destination = resolveThroughExistingPath(resolved.absolutePath);
    const internalRoot = resolveThroughExistingPath(resolve(ctx.projectRoot, '.saivage'));
    if (isWithinDestination(internalRoot, destination))
      throw toolInputError('Cannot modify Saivage internal state directories.');
    if (looksLikeSecretPath(destination))
      throw toolInputError(
        'Write access to the resolved destination is blocked for security reasons.',
      );
  }
  try {
    if (lstatSync(resolved.absolutePath).isSymbolicLink())
      throw toolInputError(
        `Write access to symlink '${resolved.relativePath}' is blocked for security reasons.`,
      );
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  return resolved;
}

function resolveWritePath(ctx: WorkspaceContext, raw: string, tool: string): WritableToolPath {
  const resolved = resolveScopedPath(vfsCtx(ctx, tool), raw, 'write');
  if (resolved === null) {
    return { kind: 'project', ...assertWritable(ctx.projectRoot, raw), isRoot: false };
  }
  const writable = assertScopedWritable(ctx, raw, resolved);
  if (writable.kind === 'record')
    throw new Error('Logical record writes must be handled before filesystem path resolution.');
  if (writable.kind === 'work')
    throw new Error('Read-only work paths must be rejected by scoped path resolution.');
  return writable.kind === 'cardwork' ? writable : { ...writable, kind: writable.kind };
}

function resolveThroughExistingPath(absolutePath: string): string {
  let existing = absolutePath;
  const suffix: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(existing), ...suffix);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      suffix.unshift(basename(existing));
      existing = dirname(existing);
    }
  }
}

function admitSourceWrite(ctx: WorkspaceContext, absolutePath: string): void {
  if (!ctx.assertGlobalSourceWrite) return;
  const destination = resolveThroughExistingPath(absolutePath);
  try {
    ctx.assertGlobalSourceWrite(destination);
  } catch (error) {
    throw toolInputError(error instanceof Error ? error.message : String(error));
  }
}

export function readWorkspaceImageSource(
  ctx: WorkspaceContentContext,
  path: string,
  maxBytes: number,
): { bytes: Buffer; sourcePath: string } {
  assertWorkspaceAuthority(ctx, ['view_image']);
  const resolved = resolveLexicalImagePath(vfsCtx(ctx, 'view_image'), path);
  if (
    resolved.kind === 'project' &&
    (resolved.relativePath === '.saivage' || resolved.relativePath.startsWith('.saivage/'))
  )
    throw toolInputError('Internal Saivage paths require an admitted work or tmp URL.');
  if (isReplacementTempPath(resolved.absolutePath)) throw rawContentUnavailable();
  const contained = resolveContainedProjectPath(ctx.projectRoot, resolved.absolutePath);
  if (!contained.safe) throw toolInputError(contained.reason);
  const lexicalFilterRel =
    resolved.kind === 'work' || resolved.kind === 'tmp'
      ? resolved.relativePath.replace(/^\.saivage\/work(?:\/|$)/, '')
      : resolved.relativePath;
  if (isHiddenPath(ctx.projectRoot, resolved.absolutePath, lexicalFilterRel))
    throw toolInputError('Image source resolves to a blocked path.');
  const realRel = contained.realTargetProjectRelativePath ?? contained.relativePath;
  const filterRel = realRel.startsWith('.saivage/work/')
    ? realRel.slice('.saivage/work/'.length)
    : realRel;
  if (
    !filterRel ||
    isHiddenPath(ctx.projectRoot, resolve(ctx.projectRoot, realRel), filterRel) ||
    (realRel.startsWith('.saivage/') &&
      (resolved.kind === 'project' || !realRel.startsWith('.saivage/work/')))
  )
    throw toolInputError('Image source resolves to a blocked path.');
  const st = statSync(resolved.absolutePath);
  if (!st.isFile()) throw toolInputError('view_image requires a file.');
  if (
    isReplacementTempPath(realRel) ||
    isSelectedConfigPath(
      resolved.absolutePath,
      ctx.selectedConfigPath,
      contained.realTargetAbsolutePath,
    )
  )
    throw rawContentUnavailable();
  if (st.size > maxBytes)
    throw toolInputError('Image source exceeds 32 MiB; generate a smaller source.');
  const bytes = readFileSync(resolved.absolutePath);
  if (bytes.length > maxBytes)
    throw toolInputError('Image source exceeds 32 MiB; generate a smaller source.');
  return { bytes, sourcePath: displayPathForResolved(ctx.projectRoot, resolved) };
}

export function resolveWorkspaceUrl(
  ctx: WorkspaceContentContext,
  { url }: z.infer<typeof resolveWorkspaceUrlInputSchema>,
): ReturnType<typeof resolveWorkspaceUrlPath> {
  const context = vfsCtx(ctx, 'resolve_workspace_url');
  assertWorkspaceAuthority(ctx, ['resolve_workspace_url']);
  const data = resolveWorkspaceUrlPath(
    { ...context, selectedConfigPath: ctx.selectedConfigPath },
    url,
  );
  if (utf8ByteLength(settledSuccessBytes(data)) > DISCOVERY_RESPONSE_MAX_BYTES)
    throw toolInputError('Workspace resolution exceeds the response byte limit.');
  return data;
}

type GlobProjectParams = z.input<typeof globWorkspaceInputSchema>;
type GrepProjectParams = z.input<typeof grepWorkspaceInputSchema>;
type GrepMatch = { path: string; line: number; preview: string };

function searchWindow<T>(position: CollectionPosition, maxResults: number) {
  let total = 0;
  const retained: T[] = [];
  return {
    add(item: T): void {
      if (total >= position.item_index && retained.length < maxResults) retained.push(item);
      total += 1;
    },
    total: (): number => total,
    item: (globalIndex: number): T => retained[globalIndex - position.item_index]!,
  };
}

function patchPaths(patch: string): string[] {
  const paths = new Set<string>();
  for (const line of patch.split('\n')) {
    if (
      /^(?:new|deleted) file mode |^old mode |^new mode |^similarity index |^rename from |^rename to |^GIT binary patch/.test(
        line,
      )
    )
      throw toolInputError(
        'Unsupported patch feature. Only text add/modify/delete diffs are allowed.',
      );
    const match = /^(?:---|\+\+\+)\s+(\S+)/.exec(line);
    if (!match) continue;
    const raw = match[1];
    if (raw === '/dev/null') continue;
    const clean = raw.replace(/^[ab]\//, '');
    if (
      !clean ||
      isAbsolute(clean) ||
      hasParentPathSegment(clean) ||
      /^[a-z][a-z0-9+.-]*:\/\/\//i.test(clean)
    )
      throw toolInputError(`Unsafe patch path '${raw}'.`);
    paths.add(clean);
  }
  return [...paths];
}

interface WorkspaceReadOutcome {
  readonly data: unknown;
  readonly record_observations: readonly RecordSelectionObservation[];
}

export async function readProject(
  ctx: WorkspaceContentContext,
  params: ReadProjectParams,
): Promise<WorkspaceReadOutcome> {
  const cap = params.response_bytes ?? DISCOVERY_RESPONSE_MAX_BYTES;
  const collectionPosition = (): CollectionPosition => {
    if (params.position === undefined) return { item_index: 0, item_byte_offset: 0 };
    if (params.position.kind !== 'collection')
      throw new ToolArgumentValidationError(
        `Path kind requires a collection position, got '${params.position.kind}'.`,
      );
    return {
      item_index: params.position.item_index,
      item_byte_offset: params.position.item_byte_offset,
    };
  };
  const textOffset = (): number => {
    if (params.position === undefined) return 0;
    if (params.position.kind !== 'text')
      throw new ToolArgumentValidationError(
        `Path kind requires a text position, got '${params.position.kind}'.`,
      );
    return params.position.byte_offset;
  };
  const readContext = vfsCtx(ctx, 'read');
  if (!params.path.startsWith('record:///')) assertWorkspaceAuthority(ctx, ['read']);
  const resolved = resolveAgentReadPath(readContext, params.path, 'read');
  const linePosition = params.position?.kind === 'lines' ? params.position : undefined;
  if (linePosition) {
    if (params.metadata_only === true || resolved.kind === 'record')
      throw new ToolArgumentValidationError(
        'A line position requires an ordinary file content read.',
      );
    if (linePosition.end_line < linePosition.start_line)
      throw new ToolArgumentValidationError(
        'end_line must be greater than or equal to start_line.',
      );
  }

  if (resolved.kind === 'record' && resolved.recordKind === 'directory') {
    const listing = await listScopedPath(readContext, params.path);
    if (listing.kind !== 'records')
      throw new Error('Record directory listing did not return records.');
    if (params.metadata_only === true) {
      const { data } = packTextSliceData({
        text: `record:///${resolved.cardId}`,
        byteOffset: textOffset(),
        cap,
        render: (slice: TextSlice) => ({
          metadata_only: true,
          is_directory: true,
          entries_count: listing.records.length,
          path: slice,
        }),
      });
      return { data, record_observations: [] };
    }
    const items = listing.records.map((record) => ({
      name: record.name,
      format: record.format,
      state: record.state,
      revision: record.revision,
      head_id: record.head_id,
      current_url: record.current_url,
      accepted_version_url: record.accepted_version_url,
    }));
    const { data } = packCollectionData({
      cap,
      total: items.length,
      position: collectionPosition(),
      item: (index) => items[index]!,
      render: (page: CollectionPage) => ({
        path: `record:///${resolved.cardId}`,
        is_directory: true,
        total_entries: items.length,
        records: page,
      }),
    });
    return { data, record_observations: [] };
  }

  if (resolved.kind === 'record') {
    const observations = (
      exposure: RecordSelectionObservation['exposure'],
    ): readonly RecordSelectionObservation[] => {
      const projection = resolved.recordProjection;
      const identity = {
        cardId: resolved.cardId,
        recordName: resolved.filename,
        view: 'effective' as const,
        exposure,
      };
      if (projection?.headId === null)
        return [
          observeRecordProjection({
            ...identity,
            projection,
            selectionKind: 'historical',
          }),
        ];
      const effective = observeRecordProjection({
        cardId: resolved.cardId,
        recordName: resolved.filename,
        projection,
        view: 'effective',
        selectionKind: 'current',
        exposure,
      });
      if (!resolved.currentSelection) return [effective];
      return [
        effective,
        observeRecordProjection({
          cardId: resolved.cardId,
          recordName: resolved.filename,
          projection,
          view: 'accepted',
          selectionKind: 'current',
          exposure:
            resolved.recordProjection?.draft || !resolved.recordProjection?.accepted
              ? { kind: 'metadata' }
              : exposure,
        }),
      ];
    };
    const base = {
      record_url: resolved.recordUrl,
      card_id: resolved.cardId,
      name: resolved.filename,
      format: resolved.format,
      state: resolved.state,
      revision: resolved.revision,
      head_id: resolved.headId,
      version: resolved.version,
      accepted_version_url: resolved.acceptedVersionUrl,
      committed_at: resolved.committedAt,
      content_author: resolved.contentAuthor,
      total_bytes: resolved.size,
    };
    const offset = textOffset();
    if (params.metadata_only === true) {
      const { data } = packTextSliceData({
        text: resolved.recordUrl,
        byteOffset: offset,
        cap,
        render: (slice: TextSlice) => ({
          ...base,
          metadata_only: true,
          is_directory: false,
          path: slice,
        }),
      });
      return { data, record_observations: observations({ kind: 'metadata' }) };
    }
    const { data, slice: exposedSlice } = packTextSliceData({
      text: resolved.content,
      byteOffset: offset,
      cap,
      render: (slice: TextSlice) => ({ ...base, path: resolved.recordUrl, content: slice }),
    });
    return {
      data,
      record_observations: observations(
        exposedSlice.offset_bytes === 0 && exposedSlice.utf8_bytes === resolved.size
          ? { kind: 'full_body' }
          : {
              kind: 'slice',
              offset_bytes: exposedSlice.offset_bytes,
              utf8_bytes: exposedSlice.utf8_bytes,
              total_bytes: resolved.size,
            },
      ),
    };
  }

  const { absolutePath, relativePath } = resolved;
  const st = (resolved.kind === 'cardwork' ? lstatSync : statSync)(absolutePath);
  const baseRecord = { path: displayPathForResolved(ctx.projectRoot, resolved) };

  if (params.metadata_only === true) {
    if (!st.isDirectory() && !st.isFile())
      throw toolInputError(`Unsupported file type: ${relativePath}`);
    let entriesCount: number | undefined;
    if (st.isDirectory()) {
      const entries = listVisibleDirectoryEntries(ctx, resolved);
      entriesCount = entries.length;
    }
    const scalars = {
      metadata_only: true as const,
      is_directory: st.isDirectory() as boolean,
      size: st.size,
      mtime: st.mtime.toISOString(),
    };
    const { data } = packTextSliceData({
      text: baseRecord.path,
      byteOffset: textOffset(),
      cap,
      render: (slice: TextSlice) => ({
        ...scalars,
        ...(entriesCount !== undefined ? { entries_count: entriesCount } : {}),
        path: slice,
      }),
    });
    return { data, record_observations: [] };
  }

  if (st.isDirectory()) {
    if (linePosition)
      throw new ToolArgumentValidationError(
        'A line position requires an ordinary file content read.',
      );
    const entries = listVisibleDirectoryEntries(ctx, resolved);
    const items = entries.map((entry) => ({ name: entry.name, type: entry.type }));
    const { data } = packCollectionData({
      cap,
      total: items.length,
      position: collectionPosition(),
      item: (index) => items[index]!,
      render: (page: CollectionPage) => ({
        ...baseRecord,
        is_directory: true,
        total_entries: items.length,
        entries: page,
      }),
    });
    return { data, record_observations: [] };
  }

  if (!st.isFile()) throw toolInputError(`Unsupported file type: ${relativePath}`);
  if (isProtectedRawContent(ctx, absolutePath, resolved.realPath)) throw rawContentUnavailable();
  const offset = linePosition ? 0 : textOffset();
  const assertText = (sample: Buffer): void => {
    if (isBinarySample(sample))
      throw toolInputError(`Cannot read binary file as text: ${relativePath}`);
  };
  const tooLarge = (totalBytes?: number): WorkspaceReadOutcome => {
    const data = {
      ...baseRecord,
      content: null,
      ...(totalBytes === undefined ? {} : { total_bytes: totalBytes }),
      too_large: true,
      max_bytes: MAX_READ_FILE_BYTES,
      message: `File is larger than ${MAX_READ_FILE_BYTES} bytes and was not read inline. Use metadata_only to inspect file metadata, or grep/glob to find narrower text targets before reading.`,
    };
    if (linePosition && utf8ByteLength(settledSuccessBytes(data)) > cap)
      throw new DiscoveryBudgetTooSmallError(cap);
    return { data, record_observations: [] };
  };
  if (st.size > MAX_READ_FILE_BYTES) {
    assertText(readFileHead(absolutePath, READ_HEAD_SAMPLE_BYTES));
    return tooLarge(st.size);
  }
  if (linePosition) {
    const buffer = readLineCandidate(absolutePath);
    assertText(buffer.subarray(0, READ_HEAD_SAMPLE_BYTES));
    if (buffer.length > MAX_READ_FILE_BYTES) return tooLarge();
    return {
      data: packReadLines(buffer, baseRecord.path, linePosition, cap),
      record_observations: [],
    };
  }
  const buffer = readFileSync(absolutePath);
  assertText(buffer.subarray(0, READ_HEAD_SAMPLE_BYTES));
  const content = buffer.toString('utf8');
  const { data } = packTextSliceData({
    text: content,
    byteOffset: offset,
    cap,
    render: (slice: TextSlice) => ({
      ...baseRecord,
      size: st.size,
      mtime: st.mtime.toISOString(),
      total_bytes: utf8ByteLength(content),
      content: slice,
    }),
  });
  return { data, record_observations: [] };
}

export type WorkspaceMutationOutcome =
  | import('../contracts/record-mutation.js').RecordMutationResult
  | { kind: 'applied'; data: Record<string, unknown> };

function assertWorkspaceAuthority(ctx: WorkspaceContext, tools: readonly string[]): void {
  if (!ctx.authority) throw new Error('Workspace tools require bound direct-object authority.');
  for (const tool of tools)
    assertReachedObjectAuthority(ctx.authority, tool, { kind: 'workspace' });
}

function createWriteParents(parent: string, writeFloor: string | undefined): void {
  if (writeFloor === undefined) {
    mkdirSync(parent, { recursive: true });
    return;
  }
  // Recursive mkdir would recreate a required floor removed after admission.
  if (parent === writeFloor) return;
  let current = writeFloor;
  for (const component of relative(writeFloor, parent).split(sep)) {
    current = join(current, component);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (stat === undefined) mkdirSync(current);
    else if (!stat.isDirectory())
      throw toolInputError('Write parents require ordinary directories.');
  }
}

export async function writeProject(
  ctx: WorkspaceContext,
  params: { path: string; content: string },
  requiredTools: readonly ('write' | 'webfetch')[] = ['write'],
): Promise<WorkspaceMutationOutcome> {
  if (params.path.startsWith('record:///')) {
    if (!ctx.recordMutations || !ctx.authority || !ctx.agentName)
      throw new Error('Record writes require bound runtime authority.');
    return ctx.recordMutations.mutate({
      path: params.path,
      operation: 'write',
      content: params.content,
      surface: 'card_agent',
      agentName: ctx.agentName,
      authority: ctx.authority,
      requiredTools,
      onRecordWritten: ctx.onRecordWritten,
    });
  }
  assertWorkspaceAuthority(ctx, requiredTools);
  const resolved = resolveWritePath(
    ctx,
    params.path,
    requiredTools.includes('webfetch') ? 'webfetch' : 'write',
  );
  const { absolutePath, relativePath } = resolved;
  const scoped = parseScopedPathScheme(params.path);
  const destination_kind = scoped === null ? 'project_relative' : `${resolved.kind}_url`;
  const target =
    resolved.kind === 'cardwork'
      ? resolved.locator
      : scoped === null
        ? relativePath.replaceAll('\\', '/')
        : buildScopedPathUrl(
            resolved.kind,
            parseScopedPathUrl(params.path, resolved.kind).segments,
          );
  admitSourceWrite(ctx, absolutePath);
  createWriteParents(dirname(absolutePath), resolved.writeFloor);
  writeFileSync(absolutePath, params.content, 'utf8');
  return {
    kind: 'applied',
    data: {
      destination_kind,
      target,
      bytes: Buffer.byteLength(params.content, 'utf8'),
      written: true,
    },
  };
}

export function authorizeWriteProject(
  ctx: WorkspaceContext,
  params: { path: string; content?: string },
): void {
  if (params.path.startsWith('record:///')) {
    // Runtime record admission owns this destination, including the Webfetch/write intersection.
    if (!ctx.recordMutations || !ctx.authority)
      throw new Error('Record saves require bound runtime authority.');
    return;
  }
  if (params.path.startsWith('work:///'))
    throw toolInputError('Webfetch save_as does not support work URLs.');
  assertWorkspaceAuthority(ctx, ['write', 'webfetch']);
  admitSourceWrite(ctx, resolveWritePath(ctx, params.path, 'webfetch').absolutePath);
}

export async function globProject(
  ctx: WorkspaceContentContext,
  params: GlobProjectParams,
): Promise<unknown> {
  const position = params.position ?? { item_index: 0, item_byte_offset: 0 };
  const maxResults = params.max_results ?? 200;
  const cap = params.response_bytes ?? DISCOVERY_RESPONSE_MAX_BYTES;
  const pattern = globToRegExp(params.pattern);
  const window = searchWindow<string>(position, maxResults);
  if (!params.directory.startsWith('record:///')) assertWorkspaceAuthority(ctx, ['glob']);
  const searchContext = { ...vfsCtx(ctx, 'glob'), selectedConfigPath: ctx.selectedConfigPath };
  const scoped = resolveAgentReadPath(searchContext, params.directory, 'search');
  await visitScopedFiles(searchContext, scoped, async (entry) => {
    if (pattern.test(entry.matchPath) || pattern.test(entry.displayPath))
      window.add(entry.displayPath);
  });
  const total = window.total();
  return packCollectionData({
    cap,
    total,
    position,
    maxItems: maxResults,
    item: window.item,
    render: (matches: CollectionPage) => ({ matches }),
  }).data;
}

export async function grepProject(
  ctx: WorkspaceContentContext,
  params: GrepProjectParams,
): Promise<unknown> {
  const raw = params.path ?? '.';
  const position = params.position ?? { item_index: 0, item_byte_offset: 0 };
  const maxResults = params.max_results ?? 200;
  const cap = params.response_bytes ?? DISCOVERY_RESPONSE_MAX_BYTES;
  if (!raw.startsWith('record:///')) assertWorkspaceAuthority(ctx, ['grep']);
  const searchContext = { ...vfsCtx(ctx, 'grep'), selectedConfigPath: ctx.selectedConfigPath };
  const scoped = resolveAgentReadPath(searchContext, raw, 'search');
  let regex: RegExp;
  try {
    regex = new RegExp(params.pattern);
  } catch (error) {
    throw toolInputError(error instanceof Error ? error.message : String(error));
  }
  const include = params.include ? globToRegExp(params.include) : null;
  const window = searchWindow<GrepMatch>(position, maxResults);
  let contentTruncated = false;
  const onMatch = (match: GrepMatch): void => window.add(match);

  await visitScopedFiles(searchContext, scoped, async (entry) => {
    if (include && !include.test(entry.matchPath) && !include.test(entry.displayPath)) return;
    if (entry.kind !== 'record' && isProtectedRawContent(ctx, entry.absolutePath, entry.realPath)) {
      if (entry.kind === 'direct-file') throw rawContentUnavailable();
      return;
    }
    const outcome =
      entry.kind !== 'record'
        ? await scanFile(entry.absolutePath, entry.displayPath, regex, onMatch)
        : scanRecordText(entry.content, entry.displayPath, regex, onMatch);
    contentTruncated ||= outcome.contentTruncated;
  });
  const total = window.total();
  return packCollectionData({
    cap,
    total,
    position,
    maxItems: maxResults,
    item: window.item,
    render: (matches: CollectionPage) => ({
      matches,
      content_truncated: contentTruncated,
      max_line_chars: MAX_GREP_LINE_CHARS,
    }),
  }).data;
}

interface GrepScanOutcome {
  contentTruncated: boolean;
}

function scanRecordText(
  content: string,
  displayPath: string,
  regex: RegExp,
  onMatch: (match: GrepMatch) => void,
): GrepScanOutcome {
  let contentTruncated = false;
  for (const [index, rawLine] of content.split(/\r?\n/).entries()) {
    const line = rawLine.slice(0, MAX_GREP_LINE_CHARS);
    contentTruncated ||= line.length !== rawLine.length;
    regex.lastIndex = 0;
    if (regex.test(line))
      onMatch({ path: displayPath, line: index + 1, preview: line.slice(0, 500) });
  }
  return { contentTruncated };
}

async function scanFile(
  absolutePath: string,
  displayPath: string,
  regex: RegExp,
  onMatch: (match: GrepMatch) => void,
): Promise<GrepScanOutcome> {
  const stream = createReadStream(absolutePath, { highWaterMark: GREP_STREAM_CHUNK_BYTES });
  const decoder = new StringDecoder('utf8');
  const initialChunks: Buffer[] = [];
  let initialBytes = 0;
  let classified = false;
  let linePrefix = '';
  let lineChars = 0;
  let lineNumber = 1;
  let contentTruncated = false;
  let pendingCarriageReturn = false;

  const append = (char: string) => {
    if (lineChars < MAX_GREP_LINE_CHARS) {
      linePrefix += char;
      lineChars += 1;
    } else {
      contentTruncated = true;
    }
  };

  const finishLine = () => {
    regex.lastIndex = 0;
    if (regex.test(linePrefix)) {
      const preview = linePrefix.slice(0, 500);
      onMatch({
        path: displayPath,
        line: lineNumber,
        preview,
      });
    }
    linePrefix = '';
    lineChars = 0;
    lineNumber += 1;
  };

  const consumeText = (text: string) => {
    for (const char of text) {
      if (char === '\n') {
        pendingCarriageReturn = false;
        finishLine();
        continue;
      }
      if (pendingCarriageReturn) append('\r');
      pendingCarriageReturn = char === '\r';
      if (!pendingCarriageReturn) append(char);
    }
  };

  try {
    for await (const rawChunk of stream) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      if (!classified) {
        initialChunks.push(chunk);
        initialBytes += chunk.length;
        if (initialBytes < GREP_HEAD_SAMPLE_BYTES) continue;
        const initial = Buffer.concat(initialChunks, initialBytes);
        if (isBinarySample(initial.subarray(0, GREP_HEAD_SAMPLE_BYTES))) {
          stream.destroy();
          return { contentTruncated: false };
        }
        classified = true;
        consumeText(decoder.write(initial));
      } else {
        consumeText(decoder.write(chunk));
      }
    }

    if (!classified) {
      const initial = Buffer.concat(initialChunks, initialBytes);
      if (isBinarySample(initial)) return { contentTruncated: false };
      consumeText(decoder.write(initial));
    }
    consumeText(decoder.end());
    if (pendingCarriageReturn) append('\r');
    finishLine();
    return { contentTruncated };
  } catch (error) {
    stream.destroy();
    throw error;
  }
}

export async function editProject(
  ctx: WorkspaceContentContext,
  params: { path: string; old_string: string; new_string: string; replace_all?: boolean },
): Promise<WorkspaceMutationOutcome> {
  if (params.path.startsWith('record:///')) {
    if (!ctx.recordMutations || !ctx.authority || !ctx.agentName)
      throw new Error('Record edits require bound runtime authority.');
    return ctx.recordMutations.mutate({
      path: params.path,
      operation: 'edit',
      oldString: params.old_string,
      newString: params.new_string,
      replaceAll: params.replace_all,
      surface: 'card_agent',
      agentName: ctx.agentName,
      authority: ctx.authority,
      requiredTools: ['edit'],
      onRecordWritten: ctx.onRecordWritten,
    });
  }
  assertWorkspaceAuthority(ctx, ['edit']);
  const resolved = resolveWritePath(ctx, params.path, 'edit');
  const { absolutePath, relativePath } = resolved;
  admitSourceWrite(ctx, absolutePath);
  if (isReplacementTempPath(absolutePath)) throw rawContentUnavailable();
  const realPath = realpathSync(absolutePath);
  if (
    isReplacementTempPath(realPath) ||
    isSelectedConfigPath(absolutePath, ctx.selectedConfigPath, realPath)
  )
    throw rawContentUnavailable();
  const content = readFileSync(absolutePath, 'utf8');
  const occurrences = content.split(params.old_string).length - 1;
  if (occurrences === 0) throw toolInputError('old_string was not found.');
  if (occurrences > 1 && params.replace_all !== true)
    throw toolInputError('old_string appears multiple times; set replace_all to true.');
  const next =
    params.replace_all === true
      ? content.split(params.old_string).join(params.new_string)
      : content.replace(params.old_string, params.new_string);
  writeFileSync(absolutePath, next, 'utf8');
  return {
    kind: 'applied',
    data: {
      path: resolved.kind === 'cardwork' ? resolved.locator : relativePath,
      replacements: params.replace_all === true ? occurrences : 1,
      bytes: Buffer.byteLength(next, 'utf8'),
      edited: true,
    },
  };
}

export async function applyProjectPatch(
  ctx: WorkspaceContext,
  params: { patch: string },
): Promise<unknown> {
  const affected = patchPaths(params.patch);
  if (affected.length === 0) throw toolInputError('Patch does not contain any file changes.');
  assertWorkspaceAuthority(ctx, ['apply_patch']);
  for (const path of affected)
    admitSourceWrite(ctx, assertWritable(ctx.projectRoot, path).absolutePath);
  const check = spawnSync('git', ['apply', '--check', '--'], {
    cwd: ctx.projectRoot,
    input: params.patch,
    encoding: 'utf8',
  });
  if (check.status !== 0)
    throw toolInputError(check.stderr || check.stdout || 'Patch check failed.');
  const applied = spawnSync('git', ['apply', '--'], {
    cwd: ctx.projectRoot,
    input: params.patch,
    encoding: 'utf8',
  });
  if (applied.status !== 0)
    throw toolInputError(applied.stderr || applied.stdout || 'Patch apply failed.');
  return { changed_files: affected, applied: true };
}
