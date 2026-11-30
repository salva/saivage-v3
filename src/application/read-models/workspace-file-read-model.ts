import { isUtf8 } from 'node:buffer';
import { readdirSync, readFileSync, statSync, type Stats } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  buildScopedPathUrl,
  parseScopedPathUrl,
  type OperatorApiHandlerResult,
  type WorkspaceFilesListResponse,
  MAX_IMAGE_SOURCE_BYTES,
  throwIfPublicationOutcomeUnknown,
} from '../../contracts/index.js';
import {
  inspectStaticRaster,
  RasterInputError,
  isRasterDecodeInputError,
} from '../../utils/index.js';
import {
  classifyCardPathAlias,
  hasParentPathSegment,
  isReadBlocked,
  isRedacted,
  isReplacementTempPath,
  isReservedCardPath,
  isSelectedConfigPath,
  isWithinReadRoot,
  resolveContainedProjectPath,
  workUrlFromAbsolutePath,
} from '../../workspace/index.js';
import { projectEffectiveConfigForOutbound } from '../../config/index.js';
import {
  effectiveRecordContent,
  SAIVAGE_CARDS_RELATIVE_DIR,
  SAIVAGE_WORK_RELATIVE_DIR,
} from '../../persistence/index.js';
import {
  CanonicalCardFilesReadModel,
  type CanonicalCardFilesReader,
} from './canonical-card-files-read-model.js';
import { cardIdSchema } from '../../schemas/index.js';
import type { ResolvedConfigAuthority } from '../../config/index.js';

const MAX_FILE_SIZE_BYTES = 1_048_576;

export type WorkspaceFilesListResult = OperatorApiHandlerResult<'files.list'>;
type WorkspaceFileContentResult = OperatorApiHandlerResult<'files.content'>;
export type WorkspaceTextFileContentResult =
  | Exclude<WorkspaceFileContentResult, { statusCode?: 200 }>
  | {
      statusCode?: 200;
      body: Extract<
        Extract<OperatorApiHandlerResult<'files.content'>, { statusCode?: 200 }>['body'],
        { content: string }
      >;
    };

interface ResolvedRequestPathBase {
  absolutePath: string;
  responsePath: string;
  kind: 'project' | 'work';
  policyRelativePath?: string;
  realTargetProjectRelativePath?: string;
  realTargetAbsolutePath?: string;
}
type ResolvedRequestPath =
  | (ResolvedRequestPathBase & { safe: true; policyRelativePath: string })
  | (ResolvedRequestPathBase & { safe: false; reason: string });

type FilesAdmission =
  | { kind: 'generic'; absolutePath: string; responsePath: string; pathKind: 'project' | 'work' }
  | { kind: 'reserved-card' }
  | { kind: 'rejected'; reason: string; responsePath: string; blockedSource?: true };

type RecordContentRequest =
  | { kind: 'valid'; cardId: string; filename: string; version: number | null }
  | { kind: 'invalid'; error: string };

const CANNOT_RESOLVE_REASON = 'Path cannot be resolved.';

function statIfPresent(path: string): Stats | null {
  try {
    return statSync(path);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    )
      return null;
    throw error;
  }
}

function decodeTextBuffer(buffer: Buffer): string | null {
  if (!isUtf8(buffer)) return null;
  const content = buffer.toString('utf8');
  let scalarCount = 0;
  let suspicious = 0;
  for (const scalar of content) {
    const codePoint = scalar.codePointAt(0)!;
    if (codePoint === 0) return null;
    scalarCount += 1;
    if (
      (codePoint >= 1 &&
        codePoint <= 0x1f &&
        codePoint !== 9 &&
        codePoint !== 10 &&
        codePoint !== 13) ||
      (codePoint >= 0x7f && codePoint <= 0x9f)
    )
      suspicious += 1;
  }
  if (scalarCount > 0 && suspicious / scalarCount > 0.3) return null;
  return content;
}

function parseRecordContentRequest(requestedPath: string): RecordContentRequest {
  let parsed: ReturnType<typeof parseScopedPathUrl>;
  try {
    parsed = parseScopedPathUrl(requestedPath, 'record');
  } catch {
    return { kind: 'invalid', error: 'Invalid record URL.' };
  }
  if (parsed.hadFragment || parsed.segments.length !== 1 || !parsed.query)
    return { kind: 'invalid', error: 'Invalid record URL.' };
  for (const key of parsed.query.keys())
    if (key !== 'card' && key !== 'v') return { kind: 'invalid', error: 'Invalid record URL.' };
  if (parsed.query.getAll('card').length !== 1 || parsed.query.getAll('v').length > 1)
    return { kind: 'invalid', error: 'Invalid record URL.' };
  const filename = parsed.segments[0]!;
  const rawCardId = parsed.query.get('card');
  if (!rawCardId) return { kind: 'invalid', error: 'Record URL requires card.' };
  const parsedCardId = cardIdSchema.safeParse(rawCardId);
  if (!parsedCardId.success) return { kind: 'invalid', error: 'Invalid record URL.' };
  const rawVersion = parsed.query.get('v');
  if (rawVersion === null)
    return { kind: 'valid', cardId: parsedCardId.data, filename, version: null };
  if (!/^[1-9]\d*$/u.test(rawVersion)) return { kind: 'invalid', error: 'Invalid record version.' };
  const version = Number(rawVersion);
  if (!Number.isSafeInteger(version) || version < 1)
    return { kind: 'invalid', error: 'Invalid record version.' };
  return { kind: 'valid', cardId: parsedCardId.data, filename, version };
}

export class WorkspaceFileReadModelService {
  private readonly canonicalCards: CanonicalCardFilesReadModel;

  constructor(
    private readonly projectRoot: string,
    private readonly records: () => CanonicalCardFilesReader,
    private readonly configAuthority: ResolvedConfigAuthority,
  ) {
    this.canonicalCards = new CanonicalCardFilesReadModel(records);
  }

  private isSelectedConfig(absolutePath: string, realPath?: string): boolean {
    return isSelectedConfigPath(absolutePath, this.configAuthority.path, realPath);
  }

  private resolveRequestedPath(
    admission: Extract<FilesAdmission, { kind: 'generic' }>,
  ): ResolvedRequestPath {
    const { responsePath, pathKind: kind } = admission;
    const resolved = resolveContainedProjectPath(this.projectRoot, admission.absolutePath);
    if (!resolved.safe)
      return {
        safe: false,
        absolutePath: resolved.absolutePath,
        responsePath,
        reason: resolved.reason,
        kind,
      };
    return {
      safe: true,
      absolutePath: resolved.absolutePath,
      responsePath,
      policyRelativePath: resolved.relativePath,
      realTargetProjectRelativePath: resolved.realTargetProjectRelativePath,
      realTargetAbsolutePath: resolved.realTargetAbsolutePath,
      kind,
    };
  }

  private isBlockedPath(path: {
    policyRelativePath: string;
    realTargetProjectRelativePath?: string;
  }): boolean {
    return (
      isReadBlocked(path.policyRelativePath) ||
      (path.realTargetProjectRelativePath !== undefined &&
        isReadBlocked(path.realTargetProjectRelativePath))
    );
  }

  private isRedactedPath(path: {
    policyRelativePath: string;
    realTargetProjectRelativePath?: string;
  }): boolean {
    return (
      isRedacted(path.policyRelativePath) ||
      (path.realTargetProjectRelativePath !== undefined &&
        isRedacted(path.realTargetProjectRelativePath))
    );
  }

  private admitLexicalProjectPath(
    requestedLexicalPath: string,
    responsePath: string,
    pathKind: 'project' | 'work',
  ): FilesAdmission {
    if (!requestedLexicalPath)
      return { kind: 'rejected', reason: 'Path is required.', responsePath };
    if (hasParentPathSegment(requestedLexicalPath))
      return {
        kind: 'rejected',
        reason: 'Path traversal detected. Use of ".." is not allowed.',
        responsePath,
      };
    const projectRoot = resolve(this.projectRoot);
    const absolutePath = resolve(projectRoot, requestedLexicalPath);
    if (!isWithinReadRoot(projectRoot, absolutePath))
      return { kind: 'rejected', reason: 'Path is outside the project root.', responsePath };
    const rel = relative(projectRoot, absolutePath).split(sep).join('/') || '.';
    const admittedResponsePath = pathKind === 'project' ? rel : responsePath;
    if (isReadBlocked(rel)) {
      return {
        kind: 'rejected',
        reason: `Access to "${admittedResponsePath}" is blocked for security reasons.`,
        responsePath: admittedResponsePath,
        blockedSource: true,
      };
    }

    if (isReservedCardPath(this.projectRoot, absolutePath)) {
      return { kind: 'reserved-card' };
    }

    return { kind: 'generic', absolutePath, responsePath: admittedResponsePath, pathKind };
  }

  private admitAlias(admission: Extract<FilesAdmission, { kind: 'generic' }>): FilesAdmission {
    const aliasClassification = classifyCardPathAlias(this.projectRoot, admission.absolutePath);
    if (aliasClassification === 'reserved-card') return { kind: 'reserved-card' };
    if (aliasClassification === 'indeterminate')
      return {
        kind: 'rejected',
        reason: CANNOT_RESOLVE_REASON,
        responsePath: admission.responsePath,
      };
    return admission;
  }

  private admitRequestedPath(requestedPath: string): FilesAdmission {
    if (!requestedPath.startsWith('work:///'))
      return this.admitLexicalProjectPath(requestedPath, requestedPath, 'project');

    let parsed;
    try {
      parsed = parseScopedPathUrl(requestedPath, 'work');
    } catch (error) {
      return {
        kind: 'rejected',
        reason: error instanceof Error ? error.message : String(error),
        responsePath: requestedPath,
      };
    }
    if (
      parsed.query !== null ||
      parsed.hadFragment ||
      buildScopedPathUrl('work', parsed.segments) !== requestedPath
    ) {
      return { kind: 'rejected', reason: 'Invalid work URL.', responsePath: requestedPath };
    }
    const derivedProjectPath = `${SAIVAGE_WORK_RELATIVE_DIR}/${parsed.segments.join('/')}`;
    return this.admitLexicalProjectPath(derivedProjectPath, requestedPath, 'work');
  }

  private reservedListResult(requestedPath: string): WorkspaceFilesListResult {
    return this.canonicalCards.list(requestedPath);
  }

  private reservedContentResult(requestedPath: string): WorkspaceFileContentResult {
    return this.canonicalCards.content(requestedPath);
  }

  listFiles(requestedPath = '.'): WorkspaceFilesListResult {
    const lexical = this.admitRequestedPath(requestedPath);
    const admission = lexical.kind === 'generic' ? this.admitAlias(lexical) : lexical;
    if (admission.kind === 'rejected')
      return { statusCode: 403, body: { error: admission.reason } };
    if (admission.kind === 'reserved-card') return this.reservedListResult(requestedPath);
    const resolvedPath = this.resolveRequestedPath(admission);
    if (!resolvedPath.safe) return { statusCode: 403, body: { error: resolvedPath.reason } };
    if (this.isBlockedPath(resolvedPath))
      return {
        statusCode: 403,
        body: {
          error: `Access to "${resolvedPath.responsePath}" is blocked for security reasons.`,
        },
      };
    const { absolutePath, responsePath, kind } = resolvedPath;
    const pathStat = statIfPresent(absolutePath);
    if (!pathStat)
      return { statusCode: 404, body: { error: 'Path not found', path: responsePath } };
    if (!pathStat.isDirectory())
      return { statusCode: 400, body: { error: 'Path is not a directory', path: responsePath } };
    const files = readdirSync(absolutePath).flatMap(
      (entry: string): WorkspaceFilesListResponse['files'] => {
        const entryAbsolutePath = join(absolutePath, entry);
        const lexicalEntryPath = relative(resolve(this.projectRoot), entryAbsolutePath)
          .split(sep)
          .join('/');
        if (
          kind === 'project' &&
          resolvedPath.policyRelativePath === '.saivage' &&
          entry === 'cards' &&
          lexicalEntryPath === SAIVAGE_CARDS_RELATIVE_DIR
        ) {
          const row = this.canonicalCards.syntheticCardsRow();
          return row ? [row] : [];
        }
        const childAdmission = this.admitLexicalProjectPath(
          lexicalEntryPath,
          lexicalEntryPath,
          'project',
        );
        if (childAdmission.kind !== 'generic' || this.admitAlias(childAdmission).kind !== 'generic')
          return [];
        const containedEntry = resolveContainedProjectPath(this.projectRoot, lexicalEntryPath);
        if (!containedEntry.safe || !containedEntry.relativePath) return [];
        const entryPolicyPath = {
          policyRelativePath: containedEntry.relativePath,
          realTargetProjectRelativePath: containedEntry.realTargetProjectRelativePath,
        };
        if (this.isBlockedPath(entryPolicyPath)) return [];
        const entryStat = statIfPresent(containedEntry.absolutePath);
        if (!entryStat) return [];
        return [
          {
            name: entry,
            path:
              kind === 'work'
                ? workUrlFromAbsolutePath(this.projectRoot, containedEntry.absolutePath)
                : containedEntry.relativePath,
            type: entryStat.isDirectory() ? 'directory' : 'file',
            size: entryStat.isFile() ? entryStat.size : undefined,
            modifiedAt: entryStat.mtime.toISOString(),
          },
        ];
      },
    );
    return { body: { path: responsePath, files } };
  }

  async readFileContent(requestedPath: string | undefined): Promise<WorkspaceFileContentResult> {
    return this.readContent(requestedPath, false) as Promise<WorkspaceFileContentResult>;
  }

  async readFileImage(
    requestedPath: string,
  ): Promise<OperatorApiHandlerResult<'files.image'> & { mime?: string }> {
    return this.readContent(requestedPath, true) as Promise<
      OperatorApiHandlerResult<'files.image'> & { mime?: string }
    >;
  }

  private async readContent(
    requestedPath: string | undefined,
    imageOnly: boolean,
  ): Promise<
    WorkspaceFileContentResult | (OperatorApiHandlerResult<'files.image'> & { mime?: string })
  > {
    if (!requestedPath)
      return { statusCode: 400, body: { error: 'Path query parameter is required.' } };
    if (requestedPath.startsWith('record:///')) {
      if (imageOnly)
        return {
          statusCode: 415,
          body: { error: 'Static raster preview unavailable.', path: requestedPath },
        };
      const request = parseRecordContentRequest(requestedPath);
      if (request.kind === 'invalid')
        return { statusCode: 400, body: { error: request.error, path: requestedPath } };
      {
        const result =
          request.version === null
            ? this.records().readRecordCurrent(request.cardId, request.filename)
            : this.records().readRecordVersion(request.cardId, request.filename, request.version);
        if (result.kind === 'card-not-found')
          return {
            statusCode: 404,
            body: {
              error: 'workspace_card_not_found',
              path: requestedPath,
              card_id: request.cardId,
            },
          };
        if (result.kind !== 'found' || !result.value.projection)
          return request.version === null
            ? { statusCode: 404, body: { error: 'Closed record not found.', path: requestedPath } }
            : {
                statusCode: 404,
                body: {
                  error: 'workspace_historical_version_not_found',
                  path: requestedPath,
                  historical: {
                    error: 'historical_version_not_found',
                    resource: 'authored_record',
                    owner_id: `${request.cardId}/${request.filename}`,
                    version: request.version,
                  },
                },
              };
        const record = result.value.projection;
        const effective = effectiveRecordContent(record);
        if (!effective)
          return {
            statusCode: 404,
            body: { error: 'Record content not found.', path: requestedPath },
          };
        return {
          body: {
            path:
              request.version === null
                ? record.currentUrl
                : `${record.currentUrl}&v=${request.version}`,
            size: Buffer.byteLength(effective.content),
            contentType: 'text/markdown',
            content: effective.content,
            redacted: false,
            sensitivity: 'normal',
            version: effective.version,
            modifiedAt: effective.modifiedAt,
          },
        };
      }
    }
    const lexical = this.admitRequestedPath(requestedPath);
    if (imageOnly && lexical.kind === 'generic' && isReplacementTempPath(lexical.absolutePath))
      return { statusCode: 403, body: { error: 'Raw file content is unavailable.' } };
    const admission = lexical.kind === 'generic' ? this.admitAlias(lexical) : lexical;
    if (admission.kind === 'rejected') {
      return admission.blockedSource
        ? { statusCode: 403, body: { error: admission.reason, path: admission.responsePath } }
        : { statusCode: 403, body: { error: admission.reason } };
    }
    if (admission.kind === 'reserved-card')
      return imageOnly
        ? { statusCode: 403, body: { error: 'Physical card image access is unavailable.' } }
        : this.reservedContentResult(requestedPath);
    const resolvedPath = this.resolveRequestedPath(admission);
    if (!resolvedPath.safe) return { statusCode: 403, body: { error: resolvedPath.reason } };
    if (this.isBlockedPath(resolvedPath))
      return {
        statusCode: 403,
        body: {
          error: `Access to "${resolvedPath.responsePath}" is blocked for security reasons.`,
          path: resolvedPath.responsePath,
        },
      };
    const { absolutePath, responsePath } = resolvedPath;
    const fileStat = statIfPresent(absolutePath);
    if (!fileStat)
      return { statusCode: 404, body: { error: 'File not found', path: responsePath } };
    if (fileStat.isDirectory())
      return { statusCode: 400, body: { error: 'Path is a directory', path: responsePath } };
    const shaped =
      isReplacementTempPath(absolutePath) ||
      (resolvedPath.realTargetProjectRelativePath !== undefined &&
        isReplacementTempPath(resolvedPath.realTargetProjectRelativePath));
    const redactedPath = this.isRedactedPath(resolvedPath);
    if (imageOnly && shaped)
      return { statusCode: 403, body: { error: 'Raw file content is unavailable.' } };
    const selected = this.isSelectedConfig(absolutePath, resolvedPath.realTargetAbsolutePath);
    if ((imageOnly && selected) || (!selected && (shaped || redactedPath)))
      return { statusCode: 403, body: { error: 'Raw file content is unavailable.' } };
    const maxSize = selected ? MAX_FILE_SIZE_BYTES : MAX_IMAGE_SOURCE_BYTES;
    if (fileStat.size > maxSize)
      return {
        statusCode: 413,
        body: {
          error: `File exceeds maximum size of ${maxSize} bytes.`,
          path: responsePath,
          size: fileStat.size,
          maxSize,
        },
      };
    if (selected && shaped) return this.selectedConfigContent(responsePath, fileStat.size);
    const rawBuffer = readFileSync(absolutePath);
    if (!selected) {
      let image;
      try {
        image = await inspectStaticRaster(rawBuffer);
      } catch (error) {
        throwIfPublicationOutcomeUnknown(error);
        if (!(error instanceof RasterInputError) && !isRasterDecodeInputError(error)) throw error;
        // No decoder input or physical path is included in preview failures.
        if (imageOnly)
          return {
            statusCode: 415,
            body: { error: 'Static raster preview unavailable.', path: responsePath },
          };
      }
      if (image)
        return imageOnly
          ? { body: rawBuffer, mime: image.mime }
          : {
              body: {
                path: responsePath,
                size: rawBuffer.length,
                contentType: image.mime,
                image: { width: image.width, height: image.height },
                redacted: false,
                sensitivity: 'ordinary-image',
              },
            };
    }
    if (rawBuffer.length > MAX_FILE_SIZE_BYTES)
      return {
        statusCode: 413,
        body: {
          error: 'Text file exceeds maximum preview size.',
          path: responsePath,
          size: rawBuffer.length,
          maxSize: MAX_FILE_SIZE_BYTES,
        },
      };
    const content = decodeTextBuffer(rawBuffer);
    if (content === null)
      return {
        statusCode: 415,
        body: { error: 'Binary or non-text file cannot be previewed.', path: responsePath },
      };
    if (selected) return this.selectedConfigContent(responsePath, fileStat.size);
    return {
      body: {
        path: responsePath,
        size: fileStat.size,
        contentType: 'text/plain',
        content,
        redacted: false,
        sensitivity: 'normal',
      },
    };
  }

  private selectedConfigContent(path: string, size: number): WorkspaceTextFileContentResult {
    const effective = this.configAuthority.loadEffective();
    const projected = projectEffectiveConfigForOutbound(effective.config);
    return {
      body: {
        path,
        size,
        contentType: 'application/json',
        content: `${JSON.stringify(projected, null, 2)}\n`,
        redacted: true,
        sensitivity: 'sensitive-redacted',
      },
    };
  }
}
