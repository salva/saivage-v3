import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { normalizeRel } from './glob-matcher.js';
export { globToRegExp } from './glob-matcher.js';
import {
  inspectAgentReadPath,
  isAgentReadBlocked,
  isSelectedConfigPath,
  isWithinReadRoot,
  losslessRealPath,
  resolveNativeReadPath,
} from './agent-read-path.js';

import { cardIdSchema, type AgentName } from '../schemas/index.js';
import { effectiveRecordContent } from '../persistence/index.js';
import type { CardService } from '../cards/store-api.js';
type CompleteRecordReader = Pick<
  CardService,
  'readRecordCurrent' | 'readRecordVersion' | 'listDeclaredRecordMetadata'
>;
import {
  isReadBlocked,
  isReplacementTempPath,
  resolveLexicalProjectPath,
} from './file-access-security.js';
import { looksLikeSecretPath } from './secret-paths.js';
import {
  buildScopedPathUrl,
  classifyWorkspaceUrlSyntax,
  parseScopedPathUrl,
  ModelRecordTargetWireSchema,
  type ModelRecordTargetWire,
} from '../contracts/index.js';
import {
  admitCardworkChild,
  checkCardworkReadPath,
  isCardworkComponentVisible,
  parseScopedPathScheme,
  requireAgent,
  resolveRecordReadTarget,
  resolveRecordWriteTarget,
  scopedPathResolvers,
  selectCardworkPath,
  validRecordSegment,
  workUrlFromAbsolutePath,
  type ResolvedCardworkPath,
  type ScopedPathScheme,
} from './scoped-path-schemes.js';
import {
  cardTmpRelativePath,
  SAIVAGE_WORK_RELATIVE_DIR,
  saivageWorkRoot,
} from '../persistence/index.js';
import {
  isProjectDirectoryExcluded,
  loadProjectSearchIgnore,
  type ProjectSearchIgnore,
} from './project-search-ignore.js';

type VfsMode = 'read' | 'write' | 'search';

interface VfsContext {
  selection?: {
    readonly authority: import('../tools/direct-object-authority.js').DirectObjectAuthority;
    readonly tool: string;
  };
  projectRoot: string;
  agent?: { cardId?: string; agentName?: AgentName };
  fail: (message: string) => Error;
  records?: CompleteRecordReader;
}

export type VfsResolved =
  | ResolvedCardworkPath
  | {
      kind: 'project' | 'tmp' | 'system' | 'work';
      absolutePath: string;
      relativePath: string;
      workRoot?: string;
      writeFloor?: string;
      native?: boolean;
      isRoot: boolean;
    }
  | ({ kind: 'record'; cardId: string; isRoot: boolean } & (
      | { recordKind: 'directory' }
      | {
          recordKind: 'document';
          filename: string;
          format: 'markdown';
          schema: string;
          state: 'absent' | 'baseline' | 'open' | 'closed' | 'empty';
          revision: number | null;
          headId: string | null;
          version: number | null;
          acceptedVersionUrl: string | null;
          recordUrl: string;
          currentSelection: boolean;
          recordProjection:
            | import('../persistence/authored-record-files.js').RecordProjection
            | null;
          content: string;
          committedAt: string | null;
          contentAuthor: import('../schemas/record-author.js').RecordAuthor | null;
          size: number;
        }
    ));

type VfsEntry = { name: string; type: 'dir' | 'file' };

type RecordSummary = ModelRecordTargetWire;

type ScopedFileEntry = {
  displayPath: string;
  matchPath: string;
} & (
  | { kind: 'record'; content: string }
  | { kind: 'direct-file' | 'walked-file'; absolutePath: string; realPath?: string }
);

type VfsListing =
  | { kind: 'entries'; entries: VfsEntry[] }
  | { kind: 'records'; records: RecordSummary[] };

const SKIPPED_DIRS = new Set(['.git', 'node_modules', '.saivage', 'dist', 'build', '__pycache__']);
const TMP_SCOPED_PREFIX_RE = /^\.saivage\/work\/cards\/[^/]+\/tmp\/?/;

type FsResolved = Exclude<VfsResolved, { kind: 'record' }>;
type RecordDirectoryResolved = Extract<VfsResolved, { kind: 'record'; recordKind: 'directory' }>;

export function isHiddenPath(
  projectRoot: string,
  absolutePath: string,
  relativePath: string,
): boolean {
  return (
    isReadBlocked(relativePath) ||
    looksLikeSecretPath(absolutePath) ||
    relativePath.split('/').some((part) => SKIPPED_DIRS.has(part))
  );
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function workRootOf(resolved: { kind?: string; workRoot?: unknown }): string | undefined {
  return resolved.kind === 'work' && typeof resolved.workRoot === 'string'
    ? resolved.workRoot
    : undefined;
}

export function listVisibleDirectoryEntries(
  ctx: { projectRoot: string },
  resolved: FsResolved | { kind: 'project'; absolutePath: string; relativePath: string },
): VfsEntry[] {
  const { absolutePath, relativePath } = resolved;
  if (resolved.kind === 'cardwork') {
    const entries: VfsEntry[] = [];
    for (const raw of readdirSync(absolutePath, { encoding: 'buffer' })) {
      const child = admitCardworkChild(raw, resolved.locator);
      if (!child || SKIPPED_DIRS.has(child.name)) continue;
      const path = join(absolutePath, child.name);
      if (!isCardworkComponentVisible(child.name, path)) continue;
      const stat = lstatSync(path);
      if (stat.isDirectory() || (!resolved.checkoutChildrenOnly && stat.isFile()))
        entries.push({ name: child.name, type: stat.isDirectory() ? 'dir' : 'file' });
    }
    return entries.sort((a, b) => compareStrings(a.name, b.name));
  }
  return readdirSync(absolutePath, { withFileTypes: true })
    .map((entry) => ({
      name: entry.name,
      type: entry.isDirectory() ? ('dir' as const) : ('file' as const),
      absolutePath: join(absolutePath, entry.name),
      relativePath: normalizeRel(join(relativePath === '.' ? '' : relativePath, entry.name)),
    }))
    .filter(
      (entry) =>
        !SKIPPED_DIRS.has(entry.name) &&
        !inspectAgentReadPath(entry.absolutePath, resourceRootForRead(ctx.projectRoot, resolved))
          .blocked,
    )
    .map(({ name, type }) => ({ name, type }))
    .sort((a, b) => compareStrings(a.name, b.name));
}

export async function visitFiles(
  projectRoot: string,
  start: string,
  visitor: (
    absolutePath: string,
    relativePath: string,
    realPath?: string,
  ) => Promise<boolean | void>,
  options: {
    root?: string;
    displayPath?: (absolutePath: string, relativePath: string) => string;
    projectSearchIgnore?: ProjectSearchIgnore;
    resourceRoot?: string;
    cardwork?: { locator: string; checkoutChildrenOnly?: boolean };
  } = {},
): Promise<boolean | void> {
  if (options.cardwork !== undefined) {
    const { locator: parent, checkoutChildrenOnly } = options.cardwork;
    const entries = (await readdir(start, { encoding: 'buffer' }))
      .map((raw) => admitCardworkChild(raw, parent))
      .filter((child) => child !== null)
      .sort((a, b) => compareStrings(a.name, b.name));
    for (const { name, locator } of entries) {
      if (SKIPPED_DIRS.has(name)) continue;
      const path = join(start, name);
      if (!isCardworkComponentVisible(name, path)) continue;
      const stat = await lstat(path);
      if (stat.isDirectory()) {
        if ((await visitFiles(projectRoot, path, visitor, { cardwork: { locator } })) === false)
          return false;
      } else if (!checkoutChildrenOnly && stat.isFile() && (await visitor(path, locator)) === false)
        return false;
    }
    return;
  }
  const projectRelativeStart = options.projectSearchIgnore
    ? normalizeRel(relative(realpathSync(projectRoot), realpathSync(start))) || '.'
    : '.';
  if (
    options.projectSearchIgnore &&
    isProjectDirectoryExcluded(options.projectSearchIgnore, projectRelativeStart)
  )
    return;
  const root = options.root ?? projectRoot;
  const entries = (await readdir(start, { withFileTypes: true })).sort((a, b) =>
    compareStrings(a.name, b.name),
  );
  for (const entry of entries) {
    const absolutePath = join(start, entry.name);
    const relativePath = normalizeRel(relative(root, absolutePath));
    if (entry.isDirectory()) {
      if (
        SKIPPED_DIRS.has(entry.name) ||
        inspectAgentReadPath(absolutePath, options.resourceRoot).blocked
      )
        continue;
      if ((await visitFiles(projectRoot, absolutePath, visitor, options)) === false) return false;
      continue;
    }
    if (!entry.isFile()) continue;
    const { blocked, realPath } = inspectAgentReadPath(absolutePath, options.resourceRoot);
    if (blocked) continue;
    if (
      (await visitor(
        absolutePath,
        options.displayPath ? options.displayPath(absolutePath, relativePath) : relativePath,
        realPath,
      )) === false
    )
      return false;
  }
}

export function displayPathForResolved(
  projectRoot: string,
  resolved: VfsResolved,
  absolutePath = 'absolutePath' in resolved ? resolved.absolutePath : '',
): string {
  if (resolved.kind === 'record')
    return resolved.recordKind === 'document' ? resolved.recordUrl : `record:///${resolved.cardId}`;
  if (resolved.kind === 'work') return workUrlFromAbsolutePath(projectRoot, absolutePath);
  if (resolved.kind === 'cardwork') return resolved.locator;
  return resolved.relativePath;
}

function toolFacingErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseScheme(ctx: VfsContext, raw: string): ScopedPathScheme | null {
  try {
    return parseScopedPathScheme(raw);
  } catch (error) {
    throw ctx.fail(toolFacingErrorMessage(error));
  }
}

function delegateDirectoryScheme(
  ctx: VfsContext,
  raw: string,
  mode: VfsMode | 'lexical',
  scheme: Exclude<ScopedPathScheme, 'record' | 'cardwork'>,
): FsResolved {
  if (
    (scheme === 'project' || scheme === 'work' || scheme === 'system') &&
    raw === `${scheme}:///`
  ) {
    if (scheme === 'project')
      return { kind: 'project', absolutePath: ctx.projectRoot, relativePath: '.', isRoot: true };
    if (scheme === 'work') {
      const workRoot = saivageWorkRoot(ctx.projectRoot);
      return {
        kind: 'work',
        absolutePath: workRoot,
        relativePath: SAIVAGE_WORK_RELATIVE_DIR,
        workRoot,
        isRoot: true,
      };
    }
    return { kind: 'system', absolutePath: '/', relativePath: 'system:///', isRoot: true };
  }
  try {
    const resolved = scopedPathResolvers[scheme](ctx, raw, mode);
    if (resolved.kind === 'record') throw new Error(`Unexpected record resolver for ${scheme}.`);
    return { ...resolved, isRoot: false };
  } catch (error) {
    throw ctx.fail(toolFacingErrorMessage(error));
  }
}

function parseRecordCardDirectory(ctx: VfsContext, raw: string): RecordDirectoryResolved {
  let parsed;
  try {
    parsed = parseScopedPathUrl(raw, 'record');
  } catch (error) {
    throw ctx.fail(toolFacingErrorMessage(error));
  }
  if (parsed.query !== null || parsed.hadFragment)
    throw ctx.fail(`Invalid record search URL '${raw}'.`);
  if (parsed.segments.length !== 1) throw ctx.fail(`Invalid record search URL '${raw}'.`);
  const segment = validRecordSegment(parsed.segments[0]!, 'card id', raw, ctx.fail);
  const parsedCardId = cardIdSchema.safeParse(segment);
  if (!parsedCardId.success) throw ctx.fail(`Invalid card id in record URL '${raw}'.`);
  const cardId = parsedCardId.data;
  return { kind: 'record', recordKind: 'directory', cardId, isRoot: false };
}

function resolveRecord(ctx: VfsContext, raw: string, mode: VfsMode): VfsResolved {
  if (!ctx.records) throw ctx.fail('Record operations require an injected persistence reader.');
  if (mode === 'search') return parseRecordCardDirectory(ctx, raw);
  if (mode === 'write') {
    const target = resolveRecordWriteTarget(ctx, raw);
    return {
      kind: 'record',
      recordKind: 'document',
      cardId: target.cardId,
      filename: target.filename,
      format: target.definition.format,
      schema: target.definition.schema,
      state: 'absent',
      revision: null,
      headId: null,
      version: null,
      acceptedVersionUrl: null,
      content: '',
      committedAt: null,
      contentAuthor: null,
      size: 0,
      recordUrl: target.currentUrl,
      currentSelection: true,
      recordProjection: null,
      isRoot: false,
    };
  }

  let parsed;
  try {
    parsed = parseScopedPathUrl(raw, 'record');
  } catch (error) {
    throw ctx.fail(toolFacingErrorMessage(error));
  }
  const isDocument =
    parsed.query !== null || (parsed.segments.length === 1 && parsed.segments[0]!.endsWith('.md'));
  if (!isDocument) return parseRecordCardDirectory(ctx, raw);
  const target = resolveRecordReadTarget(ctx, raw);
  const projection = target.projection;
  const effective = projection ? effectiveRecordContent(projection) : null;
  const content = effective?.content ?? '';
  const currentSelection = target.parsed.version === null;
  return {
    kind: 'record',
    recordKind: 'document',
    cardId: target.parsed.cardId,
    filename: target.parsed.name,
    format: target.definition.format,
    schema: target.definition.schema,
    state: projection?.state ?? 'absent',
    revision: projection?.revision ?? null,
    headId: projection?.headId ?? null,
    version: target.parsed.version,
    acceptedVersionUrl: projection?.acceptedVersionUrl ?? null,
    content,
    committedAt: effective?.modifiedAt ?? null,
    contentAuthor: effective?.author ?? null,
    size: Buffer.byteLength(content),
    recordUrl: currentSelection
      ? target.parsed.currentUrl
      : `${target.parsed.currentUrl}&v=${target.parsed.version}`,
    currentSelection,
    recordProjection: projection,
    isRoot: false,
  };
}

export function resolveScopedPath(ctx: VfsContext, raw: string, mode: VfsMode): VfsResolved | null {
  const scheme = parseScheme(ctx, raw);
  if (scheme === null) return null;
  if (scheme === 'record') return resolveRecord(ctx, raw, mode);
  if (scheme === 'cardwork') return scopedPathResolvers.cardwork(ctx, raw, mode);
  return delegateDirectoryScheme(ctx, raw, mode, scheme);
}

export function resolveLexicalImagePath(ctx: VfsContext, raw: string): FsResolved {
  const scheme = parseScheme(ctx, raw);
  if (scheme !== null) {
    if (scheme !== 'project' && scheme !== 'work' && scheme !== 'tmp')
      throw ctx.fail('view_image supports project, work and admitted tmp paths only.');
    return delegateDirectoryScheme(ctx, raw, 'lexical', scheme);
  }
  const path = resolveLexicalProjectPath(ctx.projectRoot, raw);
  if (!path.safe) throw ctx.fail(path.reason);
  return {
    kind: 'project',
    absolutePath: path.absolutePath,
    relativePath: path.relativePath,
    isRoot: false,
  };
}

function resourceRootForRead(
  projectRoot: string,
  resolved: { kind: string; relativePath: string; workRoot?: string },
): string | undefined {
  if (resolved.kind === 'work') return resolved.workRoot;
  if (resolved.kind === 'tmp') {
    const prefix = TMP_SCOPED_PREFIX_RE.exec(resolved.relativePath)?.[0];
    if (!prefix) throw new Error('Invalid resolved tmp path.');
    return resolve(projectRoot, prefix);
  }
  return undefined;
}

export function resolveAgentReadPath(
  ctx: VfsContext,
  raw: string,
  mode: 'read' | 'search',
): AgentReadPath {
  const resolved = resolveScopedPath(ctx, raw, mode) ?? {
    kind: 'project' as const,
    ...resolveNativeReadPath(ctx.projectRoot, raw, ctx.fail),
    native: true,
    isRoot: false,
  };
  if (resolved.kind === 'record') return resolved;
  if (resolved.kind === 'cardwork') return resolved;
  const { blocked, realPath } = inspectAgentReadPath(
    resolved.absolutePath,
    resourceRootForRead(ctx.projectRoot, resolved),
  );
  if (blocked)
    throw ctx.fail(`Access to '${resolved.relativePath}' is blocked for security reasons.`);
  return { ...resolved, realPath };
}

type WorkspaceUrlResolution =
  | { kind: 'file'; path: string; directory: string }
  | { kind: 'directory'; path: string };

export function resolveWorkspaceUrlPath(
  ctx: VfsContext & { selectedConfigPath: string },
  raw: string,
): WorkspaceUrlResolution {
  const syntax = classifyWorkspaceUrlSyntax(raw);
  if (syntax.kind === 'logical')
    throw ctx.fail(`${syntax.scheme}:/// is a logical address with no workspace filesystem path.`);
  if (syntax.kind === 'invalid') throw ctx.fail('Expected a valid workspace filesystem URL.');

  const projectRoot = resolve(ctx.projectRoot);
  const cardwork =
    syntax.scheme === 'cardwork' ? selectCardworkPath(ctx, syntax.address, raw, 'read') : undefined;
  let lexicalPath: string;
  let lexicalFloor: string | undefined;
  let directoryRoot = false;
  switch (syntax.scheme) {
    case 'cardwork':
      lexicalPath = cardwork!.absolutePath;
      lexicalFloor = saivageWorkRoot(projectRoot);
      break;
    case 'tmp': {
      requireAgent(ctx, 'tmp:///');
      const [cardId, ...suffix] = syntax.segments;
      lexicalFloor = resolve(projectRoot, cardTmpRelativePath(cardId!));
      lexicalPath = join(lexicalFloor, suffix.join('/'));
      break;
    }
    case 'work':
      lexicalFloor = saivageWorkRoot(projectRoot);
      lexicalPath = join(lexicalFloor, syntax.segments.join('/'));
      directoryRoot = syntax.segments.length === 0;
      break;
    case 'project':
    case 'system':
      lexicalPath = join(
        syntax.scheme === 'project' ? projectRoot : '/',
        syntax.segments.join('/'),
      );
      directoryRoot = syntax.segments.length === 0;
      break;
  }

  const blocked = () => ctx.fail('Access to this workspace path is blocked.');
  const checkSpelling = (path: string, floor?: string) => {
    if (path.split('/').some(isReplacementTempPath) || isAgentReadBlocked(path, floor))
      throw blocked();
  };
  checkSpelling(lexicalPath, lexicalFloor);
  if (lexicalPath === resolve(ctx.selectedConfigPath)) throw blocked();

  const realPathOf = (path: string): string => {
    const realPath = losslessRealPath(path);
    if (realPath === undefined) throw ctx.fail('Workspace path is not representable as UTF-8.');
    return realPath;
  };
  try {
    if (syntax.scheme === 'cardwork') checkCardworkReadPath(ctx, syntax.address, cardwork!);
    const path = realPathOf(lexicalPath);
    let realFloor: string | undefined;
    if (syntax.scheme !== 'system') {
      const realProject = lexicalPath === projectRoot ? path : realPathOf(projectRoot);
      if (!isWithinReadRoot(realProject, path)) throw blocked();
      if (lexicalFloor !== undefined) {
        const intendedFloor = join(realProject, relative(projectRoot, lexicalFloor));
        if (directoryRoot && path !== intendedFloor) throw blocked();
        if (cardwork) {
          if (path !== join(realProject, cardwork.relativePath)) throw blocked();
          realFloor = intendedFloor;
        } else if (isWithinReadRoot(intendedFloor, path)) {
          // A redirected floor cannot grant access to private names.
          const reachedFloor = lexicalPath === lexicalFloor ? path : realPathOf(lexicalFloor);
          if (reachedFloor !== intendedFloor) throw blocked();
          realFloor = intendedFloor;
        }
      }
    }
    checkSpelling(path, realFloor);
    if (isSelectedConfigPath(lexicalPath, ctx.selectedConfigPath, path, losslessRealPath))
      throw blocked();
    const stat = statSync(path);
    if (stat.isDirectory()) return { kind: 'directory', path };
    if (!directoryRoot && stat.isFile()) return { kind: 'file', path, directory: dirname(path) };
    throw ctx.fail('Workspace URL must address an ordinary file or directory.');
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error) {
      switch (error.code) {
        case 'ENOENT':
        case 'ENOTDIR':
          throw ctx.fail('Workspace path does not exist.');
        case 'EACCES':
        case 'EPERM':
          throw ctx.fail('Workspace path is inaccessible.');
        case 'ELOOP':
        case 'ENAMETOOLONG':
          throw ctx.fail('Workspace path cannot be resolved.');
      }
    }
    throw error;
  }
}

type AgentReadPath =
  | Extract<VfsResolved, { kind: 'record' }>
  | (ResolvedCardworkPath & { realPath?: undefined })
  | (Exclude<FsResolved, ResolvedCardworkPath> & { realPath: string });

function recordSummaries(
  ctx: VfsContext,
  reader: CompleteRecordReader,
  cardId: string,
): RecordSummary[] {
  const result = reader.listDeclaredRecordMetadata(cardId, undefined, ctx.selection);
  if (result.kind === 'card-not-found') throw ctx.fail('Card not found.');
  return result.value.definitions.map(({ definition, classification }) => {
    const latest = classification.kind === 'present' ? classification.projection : null;
    const currentUrl = `record:///${definition.filename}?card=${encodeURIComponent(cardId)}`;
    return ModelRecordTargetWireSchema.parse({
      card_id: cardId,
      name: definition.filename,
      format: definition.format,
      schema: definition.schema,
      state: latest?.state ?? 'absent',
      revision: latest?.revision ?? null,
      head_id: latest?.headId ?? null,
      current_url: currentUrl,
      accepted_version_url: latest?.acceptedVersionUrl ?? null,
    });
  });
}

export async function listScopedPath(ctx: VfsContext, raw: string): Promise<VfsListing> {
  const resolved = resolveAgentReadPath(ctx, raw, 'search');
  if (resolved.kind === 'record')
    return { kind: 'records', records: recordSummaries(ctx, ctx.records!, resolved.cardId) };
  const st = (resolved.kind === 'cardwork' ? lstatSync : statSync)(resolved.absolutePath);
  if (!st.isDirectory())
    throw ctx.fail(
      `Path '${displayPathForResolved(ctx.projectRoot, resolved)}' is not a directory.`,
    );
  return { kind: 'entries', entries: listVisibleDirectoryEntries(ctx, resolved) };
}

function displayPathCallback(
  projectRoot: string,
  resolved: FsResolved,
): ((absolutePath: string, relativePath: string) => string) | undefined {
  if (resolved.kind === 'system')
    return (abs) => buildScopedPathUrl('system', normalizeRel(abs).replace(/^\/+/, '').split('/'));
  if (resolved.kind === 'work') return (abs) => workUrlFromAbsolutePath(projectRoot, abs);
  if (resolved.kind === 'tmp') return (abs) => normalizeRel(relative(projectRoot, abs));
  if (resolved.kind === 'project' && resolved.native)
    return (abs) =>
      isWithinReadRoot(resolve(projectRoot), abs) ? normalizeRel(relative(projectRoot, abs)) : abs;
  return undefined;
}

export async function visitScopedFiles(
  ctx: VfsContext & { selectedConfigPath: string },
  resolved: AgentReadPath,
  visitor: (entry: ScopedFileEntry) => Promise<boolean | void>,
): Promise<void> {
  if (resolved.kind === 'record') {
    const metadata = ctx.records!.listDeclaredRecordMetadata(
      resolved.cardId,
      undefined,
      ctx.selection,
    );
    if (metadata.kind === 'card-not-found') throw ctx.fail('Card not found.');
    for (const { classification } of [...metadata.value.definitions].sort((a, b) =>
      compareStrings(a.definition.filename, b.definition.filename),
    )) {
      const latest = classification.kind === 'present' ? classification.projection : null;
      if (latest === null) continue;
      const effective = effectiveRecordContent(latest);
      if (!effective) continue;
      if (
        (await visitor({
          kind: 'record',
          content: effective.content,
          displayPath: latest.currentUrl,
          matchPath: latest.filename,
        })) === false
      )
        return;
    }
    return;
  }

  const st = (resolved.kind === 'cardwork' ? lstatSync : statSync)(resolved.absolutePath);
  if (st.isFile()) {
    await visitor({
      kind: 'direct-file',
      absolutePath: resolved.absolutePath,
      realPath: resolved.realPath,
      displayPath: displayPathForResolved(ctx.projectRoot, resolved),
      matchPath: basename(resolved.absolutePath),
    });
    return;
  }

  const base = resolved.absolutePath;
  const projectSearchIgnore =
    resolved.kind === 'project' &&
    isWithinReadRoot(inspectAgentReadPath(ctx.projectRoot).realPath, resolved.realPath)
      ? loadProjectSearchIgnore(ctx.projectRoot, ctx.selectedConfigPath, ctx.fail)
      : undefined;
  await visitFiles(
    ctx.projectRoot,
    resolved.absolutePath,
    (absolutePath, displayPath, realPath) =>
      visitor({
        kind: 'walked-file',
        absolutePath,
        realPath,
        displayPath,
        matchPath: normalizeRel(relative(base, absolutePath)),
      }),
    {
      root:
        resolved.kind === 'system' || resolved.kind === 'tmp'
          ? resolved.absolutePath
          : workRootOf(resolved),
      displayPath: displayPathCallback(ctx.projectRoot, resolved),
      projectSearchIgnore,
      resourceRoot: resourceRootForRead(ctx.projectRoot, resolved),
      ...(resolved.kind === 'cardwork' ? { cardwork: resolved } : {}),
    },
  );
}
