import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { mkdirSync, readFileSync } from 'node:fs';

import {
  deriveRestartedContext,
  validateCompactedHistorySuccessor,
  validateConversation,
  validateConversationAppend,
  throwIfPublicationOutcomeUnknown,
  type SuccessorGenesisSeed,
  type ValidatedConversation,
} from '../contracts/index.js';
import {
  utcTimestampSchema,
  agentMessageSchema,
  conversationSessionIdentity,
  uuidV4Schema,
  positiveSafeIntegerSchema,
  type AgentMessage,
  type CompactedHistory,
  type ConversationSessionId,
} from '../schemas/index.js';
import {
  CONVERSATION_FORMAT_VERSION,
  conversationSegmentEnvelopeSchema,
  conversationVersionIndexSchema,
  versionFilename,
  type ConversationContinuation,
  type ConversationSegmentGenesis,
  type ConversationVersionEntry,
  type ConversationVersionIndex,
} from './canonical-conversation-artifacts.js';
import {
  appendRequiredEnvelope,
  consumeGrowingFile,
  inspectGrowingFile,
  readCanonicalBytes,
  readCanonicalBytesOrMissing,
  type CanonicalReadInstrumentation,
  type GrowingFileIo,
} from './growing-file.js';
import {
  cardConversationRoot,
  cardConversationVersionFile,
  cardConversationVersionIndexFile,
  cardConversationVersionsRoot,
  globalAgentConversationRoot,
  globalAgentConversationVersionFile,
  globalAgentConversationVersionIndexFile,
  globalAgentConversationVersionsRoot,
  conversationPreviousIndexFile,
} from './layout.js';
import { publishFreshFile, type PublicationTemporaryIdFactory } from './replace-file.js';
import { publishHeadFile } from './publish-head.js';
import { rowWorkReferences, type WorkGcReference } from './work-gc-protection.js';

/** Only the current selected segment supplies retention roots and a horizon. */
export function readWorkGcConversation(
  projectRoot: string,
  sessionId: ConversationSessionId,
  optional = false,
): { horizon: number | null; references: Iterable<WorkGcReference> } {
  const loc = location(projectRoot, sessionId);
  const bytes = readCanonicalBytesOrMissing(loc.indexPath);
  if (bytes === null) {
    if (optional) return { horizon: null, references: [] };
    throw new Error('Required GC conversation index is missing.');
  }
  const index = z
    .object({
      format_version: z.literal(CONVERSATION_FORMAT_VERSION),
      kind: z.literal('conversation-version-index'),
      session_id: z.literal(sessionId),
      versions: z.custom<unknown[]>(Array.isArray),
      current_version: positiveSafeIntegerSchema.nullable(),
      current_filename: z.string().nullable(),
    })
    .parse(JSON.parse(decode(loc.indexPath, bytes)));
  if (index.current_version === null || index.current_filename === null) {
    if (index.current_version !== null || index.current_filename !== null || index.versions.length)
      throw new Error('Ambiguous empty GC conversation selection.');
    return { horizon: null, references: [] };
  }
  const entry = z
    .object({
      entry_id: uuidV4Schema,
      version: z.literal(index.current_version),
      filename: z.literal(index.current_filename),
    })
    .parse(index.versions.at(-1));
  const match = /^([1-9][0-9]*)-([0-9a-f-]+)\.jsonl$/u.exec(entry.filename);
  if (!match || versionFilename(entry.version, uuidV4Schema.parse(match[2])) !== entry.filename)
    throw new Error('Invalid GC conversation selection path.');
  const path = loc.versionPath(entry.filename);
  const text = decode(path, readCanonicalBytes(path));
  if (!text.endsWith('\n')) throw new Error('GC refuses torn conversation evidence.');
  function* rows(): Generator<unknown> {
    for (const line of text.slice(0, -1).split('\n')) {
      const envelope = z
        .object({
          version: z.literal(CONVERSATION_FORMAT_VERSION),
          type: z.literal('conversation-segment'),
          rows: z.custom<unknown[]>(Array.isArray).refine((rows) => rows.length > 0),
        })
        .parse(JSON.parse(line));
      yield* envelope.rows;
    }
  }
  const source = rows();
  const genesis = z
    .object({
      format_version: z.literal(CONVERSATION_FORMAT_VERSION),
      kind: z.enum([
        'ordinary_segment_genesis',
        'compacted_segment_genesis',
        'restarted_segment_genesis',
      ]),
      id: uuidV4Schema,
      entry_id: z.literal(entry.entry_id),
      session_id: z.literal(sessionId),
      segment_version: z.literal(entry.version),
      timestamp: utcTimestampSchema,
      compaction: z.unknown().optional(),
      retained: z.unknown().optional(),
    })
    .parse(source.next().value);
  function* references(): Generator<WorkGcReference> {
    if (genesis.kind !== 'ordinary_segment_genesis') {
      const history = z
        .object({ protectedPrompts: z.custom<unknown[]>(Array.isArray) })
        .parse(
          genesis.kind === 'compacted_segment_genesis' ? genesis.compaction : genesis.retained,
        );
      if (genesis.kind === 'compacted_segment_genesis')
        yield {
          kind: 'content',
          value: z.object({ summaryText: z.string() }).parse(genesis.compaction).summaryText,
        };
      for (const prompt of history.protectedPrompts)
        yield {
          kind: 'content',
          value: z.object({ message: z.object({ content: z.string() }) }).parse(prompt).message
            .content,
        };
    }
    for (const value of source) {
      z.object({ session_id: z.literal(sessionId) }).parse(value);
      yield* rowWorkReferences(value);
    }
  }
  return {
    horizon: genesis.kind === 'compacted_segment_genesis' ? Date.parse(genesis.timestamp) : null,
    references: references(),
  };
}

export interface ConversationFileContext {
  readonly projectRoot: string;
  readonly changes?: {
    conversationChanged(target: {
      readonly session_id: ConversationSessionId;
      readonly segment_id: string;
      readonly segment_version: number;
      readonly visible_message_id: string | null;
    }): void;
    agentMembershipChanged(
      target:
        | {
            readonly scope: 'card';
            readonly cardId: Exclude<
              ReturnType<typeof conversationSessionIdentity>['cardId'],
              null
            >;
          }
        | { readonly scope: 'global-session'; readonly sessionId: ConversationSessionId },
    ): void;
  };
}
interface ConversationAppendOptions {
  readonly publicationTemporaryId?: PublicationTemporaryIdFactory;
  readonly io?: GrowingFileIo;
}
interface ConversationCatalog {
  readonly sessionId: ConversationSessionId;
  readonly createdAt: string;
  readonly versions: readonly ConversationVersionEntry[];
  readonly currentVersion: number | null;
}
export interface ConversationSegment {
  readonly index: ConversationVersionIndex;
  readonly entry: ConversationVersionEntry;
  readonly genesis: ConversationSegmentGenesis;
  readonly firstEnvelopeRowCount: number;
  readonly rows: readonly AgentMessage[];
  readonly conversation: ValidatedConversation;
}
export class ConversationHistoricalVersionNotFoundError extends Error {}
export class ConversationHistoricalVersionUnavailableError extends Error {
  constructor(
    readonly version: number,
    readonly reason: 'missing' | 'corrupt' | 'io_error',
  ) {
    super('Historical conversation segment unavailable.');
  }
}
function latestRestartVersion(index: ConversationVersionIndex, through: number): number | null {
  for (let i = through - 1; i >= 0; i--)
    if (index.versions[i]!.genesis.kind === 'restarted') return i + 1;
  return null;
}

function validationSeeds(
  genesis: ConversationSegmentGenesis,
  index: ConversationVersionIndex,
): {
  inherited:
    import('../contracts/conversation-validation.js').InheritedConversationActivation | undefined;
  successor: SuccessorGenesisSeed | undefined;
} {
  const inherited =
    genesis.kind === 'compacted_segment_genesis' &&
    genesis.continuation.kind === 'inherited_open_round'
      ? {
          markerId: genesis.continuation.activation.marker_id,
          inputId: genesis.continuation.activation.input_id,
          activeSegmentKind: genesis.continuation.active_segment_kind,
          startOrdinal: 0,
        }
      : undefined;
  const successor =
    genesis.kind === 'compacted_segment_genesis'
      ? {
          id: genesis.id,
          timestamp: genesis.timestamp,
          history: genesis.compaction,
          latestRestartVersion: latestRestartVersion(index, genesis.segment_version),
          sourceVersion: genesis.source.version,
          coveredThroughMessageId: genesis.source.covered_through_message_id,
        }
      : genesis.kind === 'restarted_segment_genesis'
        ? { sourceVersion: genesis.source.version, retained: genesis.retained }
        : undefined;
  return { inherited, successor };
}

interface ConversationLocation {
  readonly root: string;
  readonly versionsRoot: string;
  readonly indexPath: string;
  readonly versionPath: (filename: string) => string;
}
function location(projectRoot: string, sessionId: ConversationSessionId): ConversationLocation {
  const identity = conversationSessionIdentity(sessionId);
  const cardId = identity.cardId;
  return identity.cardId === null
    ? {
        root: globalAgentConversationRoot(projectRoot, identity.agentName),
        versionsRoot: globalAgentConversationVersionsRoot(projectRoot, identity.agentName),
        indexPath: globalAgentConversationVersionIndexFile(projectRoot, identity.agentName),
        versionPath: (filename) =>
          globalAgentConversationVersionFile(projectRoot, identity.agentName, filename),
      }
    : {
        root: cardConversationRoot(projectRoot, cardId!, identity.agentName),
        versionsRoot: cardConversationVersionsRoot(projectRoot, cardId!, identity.agentName),
        indexPath: cardConversationVersionIndexFile(projectRoot, cardId!, identity.agentName),
        versionPath: (filename) =>
          cardConversationVersionFile(projectRoot, cardId!, identity.agentName, filename),
      };
}
function decode(path: string, bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw new Error(`Canonical file '${path}' is malformed.`, { cause: error });
  }
}
function parseIndex(path: string): ConversationVersionIndex {
  return decodeIndex(path, readFileSync(path));
}
function decodeIndex(path: string, bytes: Buffer): ConversationVersionIndex {
  const text = decode(path, bytes);
  if (!text.endsWith('\n') || text.slice(0, -1).includes('\n'))
    throw new Error(
      `Conversation index '${path}' must contain one newline-terminated JSON object.`,
    );
  try {
    return conversationVersionIndexSchema.parse(JSON.parse(text.slice(0, -1)));
  } catch (error) {
    throw new Error(`Conversation index '${path}' is malformed.`, { cause: error });
  }
}
/** Pure selected-index inspection; never consumes a growing file or changes a selector. */
export function inspectConversationIndex(
  projectRoot: string,
  sessionId: ConversationSessionId,
  bytes: Buffer,
): ConversationVersionIndex {
  const index = decodeIndex(location(projectRoot, sessionId).indexPath, bytes);
  if (index.session_id !== sessionId)
    throw new Error(`Conversation index identity does not match '${sessionId}'.`);
  return index;
}

/** Current candidates permit a reported tail; an indexed historical predecessor must be whole. */
export function inspectConversationSegment(
  projectRoot: string,
  sessionId: ConversationSessionId,
  index: ConversationVersionIndex,
  version?: number,
  instrumentation?: CanonicalReadInstrumentation,
): {
  readonly path: string;
  readonly bytes: Buffer;
  readonly projection: ConversationSegment;
  readonly retainedLength: number;
  readonly tornSuffixLength: number;
} | null {
  const selected = selectSegment(projectRoot, sessionId, version, index);
  if (!selected) return null;
  const bytes = readCanonicalBytes(selected.path, instrumentation);
  const validate = (prefix: Buffer) =>
    validateLoadedSegment(index, selected.entry, parseSegment(selected.path, prefix), sessionId);
  const inspected =
    selected.entry.version === index.current_version
      ? inspectGrowingFile(selected.path, bytes, validate)
      : { projection: validate(bytes), retainedLength: bytes.length, tornSuffixLength: 0 };
  return { path: selected.path, bytes, ...inspected };
}

/** The offline caller owns exclusion, recheck, consent and established publication mode. */
export function restoreConversationIndex(
  projectRoot: string,
  sessionId: ConversationSessionId,
  index: ConversationVersionIndex,
  mode: 'initial' | 'replacement',
): void {
  const parsed = conversationVersionIndexSchema.parse(index);
  if (parsed.session_id !== sessionId) throw new Error('Conversation repair owner mismatch.');
  publishIndex(location(projectRoot, sessionId).indexPath, parsed, mode);
}
function parseSegment(
  path: string,
  bytes: Buffer,
): { genesis: ConversationSegmentGenesis; rows: AgentMessage[]; envelopeStarts: Set<number> } {
  const text = decode(path, bytes);
  if (text.length === 0 || !text.endsWith('\n'))
    throw new Error(`Conversation segment '${path}' has an incomplete final envelope.`);
  const all: z.infer<typeof conversationSegmentEnvelopeSchema>['rows'] = [];
  const envelopeStarts = new Set<number>();
  for (const [offset, line] of text.slice(0, -1).split('\n').entries()) {
    if (offset > 0) envelopeStarts.add(all.length - 1); // Exclude the initial genesis.
    if (!line) throw new Error(`Conversation segment '${path}' envelope ${offset + 1} is empty.`);
    try {
      all.push(...conversationSegmentEnvelopeSchema.parse(JSON.parse(line)).rows);
    } catch (error) {
      throw new Error(`Conversation segment '${path}' envelope ${offset + 1} is malformed.`, {
        cause: error,
      });
    }
  }
  const [genesis, ...retained] = all;
  if (
    !genesis ||
    (genesis.kind !== 'ordinary_segment_genesis' &&
      genesis.kind !== 'compacted_segment_genesis' &&
      genesis.kind !== 'restarted_segment_genesis')
  )
    throw new Error(`Conversation segment '${path}' must begin with exactly one genesis row.`);
  const rows: AgentMessage[] = [];
  for (const row of retained) {
    if (
      row.kind === 'ordinary_segment_genesis' ||
      row.kind === 'compacted_segment_genesis' ||
      row.kind === 'restarted_segment_genesis'
    )
      throw new Error(`Conversation segment '${path}' contains a non-initial genesis row.`);
    rows.push(row);
  }
  return { genesis, rows, envelopeStarts };
}
function emptyIndex(sessionId: ConversationSessionId): ConversationVersionIndex {
  return conversationVersionIndexSchema.parse({
    format_version: CONVERSATION_FORMAT_VERSION,
    kind: 'conversation-version-index',
    session_id: sessionId,
    created_at: new Date().toISOString(),
    versions: [],
    current_version: null,
    current_filename: null,
  });
}
function publishIndex(
  path: string,
  index: ConversationVersionIndex,
  mode: 'initial' | 'replacement',
  temporary?: PublicationTemporaryIdFactory,
): void {
  publishHeadFile(
    path,
    conversationPreviousIndexFile(path),
    serializeStrictJson(index),
    mode,
    temporary,
  );
}

export function initializeConversation(
  projectRoot: string,
  sessionId: ConversationSessionId,
  temporary?: PublicationTemporaryIdFactory,
): void {
  const target = location(projectRoot, sessionId);
  mkdirSync(target.root);
  mkdirSync(target.versionsRoot);
  publishIndex(target.indexPath, emptyIndex(sessionId), 'initial', temporary);
}
function ensureDirectory(path: string): void {
  try {
    mkdirSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}
export function initializeMissingConversation(
  projectRoot: string,
  sessionId: ConversationSessionId,
  temporary?: PublicationTemporaryIdFactory,
): boolean {
  // Optional selected Oversight actual use, never replacement of a required missing session.
  const target = location(projectRoot, sessionId);
  try {
    parseIndex(target.indexPath);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  ensureDirectory(target.root);
  ensureDirectory(target.versionsRoot);
  publishIndex(target.indexPath, emptyIndex(sessionId), 'initial', temporary);
  return true;
}
export function readConversationCatalog(
  projectRoot: string,
  sessionId: ConversationSessionId,
): ConversationCatalog {
  const index = parseIndex(location(projectRoot, sessionId).indexPath);
  if (index.session_id !== sessionId)
    throw new Error(`Conversation index identity does not match '${sessionId}'.`);
  return Object.freeze({
    sessionId,
    createdAt: index.created_at,
    versions: index.versions,
    currentVersion: index.current_version,
  });
}
export function isConversationCatalogEstablished(
  projectRoot: string,
  sessionId: ConversationSessionId,
): boolean {
  try {
    readConversationCatalog(projectRoot, sessionId);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return false;
  }
}
function selectSegment(
  projectRoot: string,
  sessionId: ConversationSessionId,
  version?: number,
  suppliedIndex?: ConversationVersionIndex,
) {
  const target = location(projectRoot, sessionId);
  const index = suppliedIndex ?? parseIndex(target.indexPath);
  if (index.session_id !== sessionId)
    throw new Error(`Conversation index identity does not match '${sessionId}'.`);
  const entry = version === undefined ? index.versions.at(-1) : index.versions[version - 1];
  if (!entry) {
    if (version !== undefined) throw new ConversationHistoricalVersionNotFoundError();
    return null;
  }
  return { index, entry, path: target.versionPath(entry.filename) };
}
function loadSegment(
  selected: NonNullable<ReturnType<typeof selectSegment>>,
  sessionId: ConversationSessionId,
): ConversationSegment {
  const { index, entry, path } = selected;
  const bytes = readCanonicalBytes(path);
  const validate = (prefix: Buffer) =>
    validateLoadedSegment(index, entry, parseSegment(path, prefix), sessionId);
  return entry.version === index.current_version
    ? consumeGrowingFile(path, bytes, validate)
    : validate(bytes);
}
function readSegment(
  projectRoot: string,
  sessionId: ConversationSessionId,
  version?: number,
  suppliedIndex?: ConversationVersionIndex,
): ConversationSegment | null {
  const selected = selectSegment(projectRoot, sessionId, version, suppliedIndex);
  return selected ? loadSegment(selected, sessionId) : null;
}
function validateLoadedSegment(
  index: ConversationVersionIndex,
  entry: ConversationVersionEntry,
  parsed: ReturnType<typeof parseSegment>,
  sessionId: ConversationSessionId,
): ConversationSegment {
  const { genesis, rows } = parsed;
  if (
    genesis.entry_id !== entry.entry_id ||
    genesis.session_id !== sessionId ||
    genesis.segment_version !== entry.version ||
    (genesis.kind === 'ordinary_segment_genesis') !== (entry.genesis.kind === 'ordinary')
  )
    throw new Error(`Conversation segment '${entry.filename}' does not match its index entry.`);
  if (genesis.kind !== 'ordinary_segment_genesis') {
    if (
      entry.genesis.kind === 'ordinary' ||
      genesis.source.version !== entry.genesis.source_version ||
      genesis.source.filename !== entry.genesis.source_filename ||
      (genesis.kind === 'compacted_segment_genesis'
        ? entry.genesis.kind !== 'compacted' ||
          genesis.source.covered_through_message_id !== entry.genesis.covered_through_message_id
        : entry.genesis.kind !== 'restarted' || (rows.length > 0 && !parsed.envelopeStarts.has(0)))
    )
      throw new Error(
        `Conversation segment '${entry.filename}' does not match its index genesis metadata.`,
      );
  }
  try {
    const { inherited, successor } = validationSeeds(genesis, index);
    const conversation = validateConversation(
      sessionId,
      rows,
      inherited,
      successor,
      parsed.envelopeStarts,
    );
    return Object.freeze({
      index,
      entry,
      genesis,
      firstEnvelopeRowCount: parsed.envelopeStarts.values().next().value ?? rows.length,
      rows: Object.freeze(rows),
      conversation,
    });
  } catch (error) {
    throw new Error(
      `Conversation '${sessionId}' segment ${entry.version} is invalid: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
export function readCurrentConversationSegment(
  projectRoot: string,
  sessionId: ConversationSessionId,
): ConversationSegment | null {
  return readSegment(projectRoot, sessionId);
}
export function readHistoricalConversationSegment(
  projectRoot: string,
  sessionId: ConversationSessionId,
  version: number,
): ConversationSegment {
  const selected = selectSegment(projectRoot, sessionId, version)!;
  try {
    return loadSegment(selected, sessionId);
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    const code = (error as NodeJS.ErrnoException).code;
    throw new ConversationHistoricalVersionUnavailableError(
      version,
      code === 'ENOENT' ? 'missing' : code ? 'io_error' : 'corrupt',
    );
  }
}
export function readConversation(
  projectRoot: string,
  sessionId: ConversationSessionId,
): ValidatedConversation {
  return readSegment(projectRoot, sessionId)?.conversation ?? validateConversation(sessionId, []);
}
function validateBatch(messages: readonly AgentMessage[]): AgentMessage[] {
  if (!messages.length) throw new Error('Conversation append requires at least one message.');
  const parsed = messages.map((message) => agentMessageSchema.parse(message));
  const sessionId = parsed[0]!.session_id;
  if (parsed.some((message) => message.session_id !== sessionId))
    throw new Error('Conversation append requires one session.');
  if (new Set(parsed.map((message) => message.id)).size !== parsed.length)
    throw new Error('Conversation append contains duplicate message ids.');
  return parsed;
}
function segmentEnvelope(rows: readonly (ConversationSegmentGenesis | AgentMessage)[]): Buffer {
  if (!rows.length) throw new Error('Conversation envelope requires at least one row.');
  return Buffer.from(
    `${JSON.stringify({ version: CONVERSATION_FORMAT_VERSION, type: 'conversation-segment', rows })}\n`,
  );
}
function serializeStrictJson(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value)}\n`);
}
function visibleMessageId(rows: readonly AgentMessage[]): string | null {
  return rows.filter((row) => row.kind !== 'provider_private').at(-1)?.id ?? null;
}

export function appendConversationBatch(
  conversations: ConversationFileContext,
  messages: readonly AgentMessage[],
  options: ConversationAppendOptions = {},
): void {
  const parsed = validateBatch(messages);
  const sessionId = parsed[0]!.session_id;
  const target = location(conversations.projectRoot, sessionId);
  const index = parseIndex(target.indexPath);
  const current = readSegment(conversations.projectRoot, sessionId, undefined, index);
  const existingIds = new Set(current?.rows.map((message) => message.id) ?? []);
  const duplicate = parsed.find((message) => existingIds.has(message.id));
  if (duplicate) throw new Error(`Conversation message '${duplicate.id}' already exists.`);
  validateConversationAppend(current?.conversation, parsed);
  let segmentVersion: number;
  let segmentId: string;
  if (!current) {
    const entryId = randomUUID();
    const filename = versionFilename(1, randomUUID());
    const timestamp = new Date().toISOString();
    const genesis = {
      format_version: CONVERSATION_FORMAT_VERSION,
      kind: 'ordinary_segment_genesis',
      id: randomUUID(),
      entry_id: entryId,
      session_id: sessionId,
      segment_version: 1,
      timestamp,
    } as const;
    const entry = {
      entry_id: entryId,
      version: 1,
      filename,
      created_at: timestamp,
      genesis: { kind: 'ordinary' },
    } as const;
    const next = conversationVersionIndexSchema.parse({
      ...index,
      versions: [entry],
      current_version: 1,
      current_filename: filename,
    });
    publishFreshFile(
      target.versionPath(filename),
      segmentEnvelope([genesis, ...parsed]),
      options.publicationTemporaryId,
    );
    publishIndex(target.indexPath, next, 'replacement', options.publicationTemporaryId);
    segmentVersion = 1;
    segmentId = entryId;
  } else {
    appendRequiredEnvelope(
      target.versionPath(current.entry.filename),
      segmentEnvelope(parsed),
      options.io,
    );
    segmentVersion = current.entry.version;
    segmentId = current.entry.entry_id;
  }
  conversations.changes?.conversationChanged({
    session_id: sessionId,
    segment_version: segmentVersion,
    segment_id: segmentId,
    visible_message_id: visibleMessageId(parsed) ?? visibleMessageId(current?.rows ?? []),
  });
  if (!current) {
    const identity = conversationSessionIdentity(sessionId);
    conversations.changes?.agentMembershipChanged(
      identity.cardId === null
        ? { scope: 'global-session', sessionId }
        : { scope: 'card', cardId: identity.cardId },
    );
  }
}

export type ConversationRestartResult =
  | { readonly kind: 'empty_catalog' | 'already_restarted' | 'outstanding_calls' }
  | {
      readonly kind: 'restarted';
      readonly previous_segment_id: string;
      readonly previous_segment_version: number;
      readonly segment_id: string;
      readonly segment_version: number;
    };

export function restartConversation(
  conversations: ConversationFileContext,
  sessionId: ConversationSessionId,
): ConversationRestartResult {
  const { cardId } = conversationSessionIdentity(sessionId);
  if (cardId === null || cardId === 'project')
    throw new Error('Only child card sessions can restart.');
  const current = readSegment(conversations.projectRoot, sessionId);
  if (!current) return { kind: 'empty_catalog' };
  if (current.entry.genesis.kind === 'restarted' && !current.rows.length)
    return { kind: 'already_restarted' };
  if (current.conversation.outstandingCalls.length) return { kind: 'outstanding_calls' };

  const target = location(conversations.projectRoot, sessionId);
  const version = current.entry.version + 1;
  const filename = versionFilename(version, randomUUID());
  const entryId = randomUUID();
  const timestamp = new Date().toISOString();
  const entry = {
    entry_id: entryId,
    version,
    filename,
    created_at: timestamp,
    genesis: {
      kind: 'restarted',
      source_version: current.entry.version,
      source_filename: current.entry.filename,
    },
  } as const;
  const next = conversationVersionIndexSchema.parse({
    ...current.index,
    versions: [...current.index.versions, entry],
    current_version: version,
    current_filename: filename,
  });
  const genesis = {
    format_version: CONVERSATION_FORMAT_VERSION,
    kind: 'restarted_segment_genesis',
    id: randomUUID(),
    entry_id: entryId,
    session_id: sessionId,
    segment_version: version,
    timestamp,
    source: { version: current.entry.version, filename: current.entry.filename },
    retained: deriveRestartedContext(current.conversation),
  } as const;
  publishFreshFile(target.versionPath(filename), segmentEnvelope([genesis]));
  publishIndex(target.indexPath, next, 'replacement');
  conversations.changes?.conversationChanged({
    session_id: sessionId,
    segment_id: entryId,
    segment_version: version,
    visible_message_id: null,
  });
  return {
    kind: 'restarted',
    previous_segment_id: current.entry.entry_id,
    previous_segment_version: current.entry.version,
    segment_id: entryId,
    segment_version: version,
  };
}

interface ConversationCompactionPublication {
  readonly identity: CompactionSuccessorIdentity;
  readonly history: CompactedHistory;
  readonly cutoffSourceIndex: number;
  readonly cutoffMessageId: string;
  readonly continuation: ConversationContinuation;
}

export type CompactionSuccessorIdentity = Readonly<{
  readonly genesisId: string;
  readonly segmentVersion: number;
  readonly entryId: string;
  readonly timestamp: string;
  readonly filename: string;
}>;

interface CompactionPublicationIo {
  readonly publishFreshFile: typeof publishFreshFile;
  readonly publishHeadFile: typeof publishHeadFile;
}

export interface CompactionPublicationOptions {
  readonly temporary?: PublicationTemporaryIdFactory;
  readonly io?: CompactionPublicationIo;
}

export function publishCompactedConversationSegment(
  conversations: ConversationFileContext,
  sessionId: ConversationSessionId,
  compaction: ConversationCompactionPublication,
  options: CompactionPublicationOptions = {},
): ValidatedConversation {
  const io = options.io ?? { publishFreshFile, publishHeadFile };
  const target = location(conversations.projectRoot, sessionId);
  const current = readSegment(conversations.projectRoot, sessionId);
  if (!current) throw new Error(`Conversation '${sessionId}' has no source segment to compact.`);
  if (current.entry.version + 1 !== compaction.identity.segmentVersion)
    throw new Error(
      'Compaction successor identity does not extend the still-current conversation head.',
    );
  const sourceRows = current.conversation.sourceRows;
  if (sourceRows[compaction.cutoffSourceIndex]?.id !== compaction.cutoffMessageId)
    throw new Error('Conversation compaction cutoff does not identify the source segment.');
  const coveredRows = sourceRows.slice(0, compaction.cutoffSourceIndex + 1);
  const { inherited: currentInherited } = validationSeeds(current.genesis, current.index);
  validateCompactedHistorySuccessor({
    source: current.conversation,
    sourceVersion: current.entry.version,
    successor: compaction.history,
    coveredRows,
  });
  const rows = sourceRows.slice(compaction.cutoffSourceIndex + 1);
  let inherited:
    import('../contracts/conversation-validation.js').InheritedConversationActivation | undefined;
  if (compaction.continuation.kind === 'inherited_open_round') {
    inherited = {
      markerId: compaction.continuation.activation.marker_id,
      inputId: compaction.continuation.activation.input_id,
      activeSegmentKind: compaction.continuation.active_segment_kind,
      startOrdinal: 0,
    };
  } else if (
    currentInherited &&
    current.conversation.rounds.some(
      (round) =>
        round.state === 'open' &&
        round.activation.source === 'compacted_genesis' &&
        round.activation.marker_id === currentInherited.markerId &&
        round.activation.input_id === currentInherited.inputId,
    )
  ) {
    throw new Error(
      'A between-rounds cutoff cannot leave an inherited open activation with no retained row.',
    );
  }
  const version = compaction.identity.segmentVersion;
  const entryId = compaction.identity.entryId;
  const timestamp = compaction.identity.timestamp;
  const filename = compaction.identity.filename;
  const genesis = {
    format_version: CONVERSATION_FORMAT_VERSION,
    kind: 'compacted_segment_genesis',
    id: compaction.identity.genesisId,
    entry_id: entryId,
    session_id: sessionId,
    segment_version: version,
    timestamp,
    source: {
      version: current.entry.version,
      filename: current.entry.filename,
      covered_through_message_id: compaction.cutoffMessageId,
    },
    compaction: compaction.history,
    continuation: compaction.continuation,
  } as const;
  const entry = {
    entry_id: entryId,
    version,
    filename,
    created_at: timestamp,
    genesis: {
      kind: 'compacted',
      source_version: current.entry.version,
      source_filename: current.entry.filename,
      covered_through_message_id: compaction.cutoffMessageId,
    },
  } as const;
  const next = conversationVersionIndexSchema.parse({
    ...current.index,
    versions: [...current.index.versions, entry],
    current_version: version,
    current_filename: filename,
  });
  const successor = validateConversation(sessionId, rows, inherited, {
    id: compaction.identity.genesisId,
    timestamp,
    history: compaction.history,
    latestRestartVersion: current.conversation.latestRestartVersion,
    sourceVersion: current.entry.version,
    coveredThroughMessageId: compaction.cutoffMessageId,
  });
  io.publishFreshFile(
    target.versionPath(filename),
    segmentEnvelope([genesis, ...rows]),
    options.temporary,
  );
  io.publishHeadFile(
    target.indexPath,
    conversationPreviousIndexFile(target.indexPath),
    serializeStrictJson(next),
    'replacement',
    options.temporary,
  );
  conversations.changes?.conversationChanged({
    session_id: sessionId,
    segment_version: version,
    segment_id: entryId,
    visible_message_id: visibleMessageId(rows),
  });
  return successor;
}
