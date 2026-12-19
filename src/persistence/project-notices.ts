import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { PublicationOutcomeUnknownError } from '../contracts/index.js';
import { looksLikeNormalizedSecretPath } from '../redaction/index.js';
import {
  cardIdSchema,
  conversationSessionIdentity,
  ConversationSessionIdSchema,
  projectNoticeBodySchema,
  utcTimestampSchema,
  uuidV4Schema,
  type ConversationSessionId,
} from '../schemas/index.js';
import {
  appendRequiredEnvelope,
  consumeGrowingFile,
  readCanonicalBytesOrMissing,
} from './growing-file.js';
import { noticeCursorFile, projectNoticesFile } from './layout.js';
import { publishFreshFile, replaceFile } from './replace-file.js';

export const MAX_WORK_DELETION_EXAMPLES = 5;
const MAX_DATA_BYTES = 8192;

/** Only complete card-work-relative spellings. Exclude all private .saivage
 * components, including blocked and redacted sources, without resolving names. */
export function isSafeWorkDeletionExample(path: string): boolean {
  if (
    Buffer.byteLength(path) > 128 ||
    /[\\:\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]/u.test(path) ||
    looksLikeNormalizedSecretPath(`/${path}`)
  )
    return false;
  return path
    .split('/')
    .every(
      (part) =>
        part !== '' &&
        part.trim() === part &&
        part !== '.' &&
        part !== '..' &&
        part !== '.saivage' &&
        part !== '.git' &&
        !part.endsWith('.saivage-tmp') &&
        !looksLikeNormalizedSecretPath(`/${part}`),
    );
}

const common = {
  id: uuidV4Schema,
  created_at: utcTimestampSchema,
};
const workDeletion = z.strictObject({
  card_id: cardIdSchema,
  deleted_count: z.int().positive(),
  deleted_logical_bytes: z.int().nonnegative(),
  examples: z.array(z.string().refine(isSafeWorkDeletionExample)).max(MAX_WORK_DELETION_EXAMPLES),
  omitted_count: z.int().nonnegative(),
});
export type WorkDeletionNotice = z.infer<typeof workDeletion>;

const rowSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('broadcast'), body: projectNoticeBodySchema }),
  workDeletion.extend({ ...common, kind: z.literal('work_deleted') }),
]);
type Row = z.infer<typeof rowSchema>;
const envelopeSchema = z.strictObject({
  version: z.literal(1),
  type: z.literal('project-notices'),
  rows: z.array(rowSchema).min(1),
});
const cursorSchema = z.strictObject({
  format_version: z.literal(1),
  kind: z.literal('notice-cursor'),
  session_id: ConversationSessionIdSchema,
  sequence: z.int().positive(),
  notice_id: uuidV4Schema,
});
export type ProjectNoticePosition = Readonly<z.infer<typeof cursorSchema>>;
interface ProjectNoticeSelection {
  readonly data: string;
  readonly position: ProjectNoticePosition;
}

// Neither native I/O causes nor parser diagnostics may escape to a caller or fatal port.
function noticeOperation<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof PublicationOutcomeUnknownError) throw new PublicationOutcomeUnknownError();
  }
  throw new Error('Project notice operation failed.');
}

function validateEnvelope(value: unknown, ids: Set<string>) {
  const envelope = envelopeSchema.parse(value);
  const cards = new Set<string>();
  for (const row of envelope.rows) {
    if (ids.has(row.id)) throw new Error('Duplicate notice identity.');
    ids.add(row.id);
    if (
      Buffer.byteLength(JSON.stringify({ rows: [presentation(row, ids.size)], more: false })) >
      MAX_DATA_BYTES
    )
      throw new Error('Notice exceeds the presentation limit.');
    if (row.kind === 'broadcast') {
      if (envelope.rows.length !== 1) throw new Error('Broadcast must stand alone.');
    } else {
      if (
        cards.has(row.card_id) ||
        new Set(row.examples).size !== row.examples.length ||
        row.examples.length + row.omitted_count !== row.deleted_count
      )
        throw new Error('Invalid work deletion summary.');
      cards.add(row.card_id);
    }
  }
  return envelope;
}

function decode(bytes: Buffer): string {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

function readFeed(path: string, ids: Set<string>, allowTruncation: boolean): Row[] | null {
  const bytes = readCanonicalBytesOrMissing(path);
  if (bytes === null) return null;
  function parse(prefix: Buffer): Row[] {
    const text = decode(prefix);
    if (!text.endsWith('\n')) throw new Error('Incomplete notice feed.');
    return text
      .slice(0, -1)
      .split('\n')
      .flatMap((line) => validateEnvelope(JSON.parse(line), ids).rows);
  }
  return allowTruncation ? consumeGrowingFile(path, bytes, parse) : parse(bytes);
}

function publish(projectRoot: string, rows: Row[]): void {
  const path = projectNoticesFile(projectRoot);
  const ids = new Set<string>();
  const previous = readFeed(path, ids, rows[0]?.kind === 'broadcast');
  const envelope = validateEnvelope({ version: 1, type: 'project-notices', rows }, ids);
  const bytes = Buffer.from(`${JSON.stringify(envelope)}\n`);
  if (previous === null) publishFreshFile(path, bytes);
  else appendRequiredEnvelope(path, bytes);
}

export function publishProjectBroadcast(projectRoot: string, body: string) {
  return noticeOperation(() => {
    const id = randomUUID();
    const created_at = new Date().toISOString();
    publish(projectRoot, [{ kind: 'broadcast', id, created_at, body }]);
    return { published: true as const, notice_id: id, created_at };
  });
}

export function publishWorkDeletionNotices(
  projectRoot: string,
  summaries: readonly WorkDeletionNotice[],
): void {
  noticeOperation(() => {
    const created_at = new Date().toISOString();
    publish(
      projectRoot,
      summaries.map((summary) => ({
        ...workDeletion.parse(summary),
        kind: 'work_deleted',
        id: randomUUID(),
        created_at,
      })),
    );
  });
}

function applies(row: Row, cardId: string | null): boolean {
  return row.kind === 'broadcast' || row.card_id === cardId;
}

function presentation(row: Row, sequence: number) {
  const { kind, created_at } = row;
  return row.kind === 'broadcast'
    ? { sequence, created_at, kind, body: row.body }
    : {
        sequence,
        created_at,
        kind,
        deleted_count: row.deleted_count,
        deleted_logical_bytes: row.deleted_logical_bytes,
        examples: row.examples,
        omitted_count: row.omitted_count,
      };
}

export function selectProjectNotices(
  projectRoot: string,
  sessionId: ConversationSessionId,
): ProjectNoticeSelection | null {
  return noticeOperation(() => {
    const { cardId } = conversationSessionIdentity(sessionId);
    const feed = readFeed(projectNoticesFile(projectRoot), new Set(), true) ?? [];
    const bytes = readCanonicalBytesOrMissing(noticeCursorFile(projectRoot, sessionId));
    let start = 0;
    if (bytes !== null) {
      const cursor = cursorSchema.parse(JSON.parse(decode(bytes)));
      const selected = feed[cursor.sequence - 1];
      if (
        cursor.session_id !== sessionId ||
        !selected ||
        selected.id !== cursor.notice_id ||
        !applies(selected, cardId)
      )
        throw new Error('Invalid notice position.');
      start = cursor.sequence;
    }

    const rows: ReturnType<typeof presentation>[] = [];
    let position: ProjectNoticePosition | null = null;
    let more = false;
    for (let i = start; i < feed.length; i++) {
      const row = feed[i]!;
      if (!applies(row, cardId)) continue;
      rows.push(presentation(row, i + 1));
      // false is the longer JSON spelling; every row fits alone by feed validation.
      if (
        rows.length > 8 ||
        Buffer.byteLength(JSON.stringify({ rows, more: false })) > MAX_DATA_BYTES
      ) {
        rows.pop();
        more = true;
        break;
      }
      position = {
        format_version: 1,
        kind: 'notice-cursor',
        session_id: sessionId,
        sequence: i + 1,
        notice_id: row.id,
      };
    }
    return position && { data: JSON.stringify({ rows, more }), position };
  });
}

export function publishProjectNoticeCursor(
  projectRoot: string,
  position: ProjectNoticePosition,
): void {
  noticeOperation(() => {
    const cursor = cursorSchema.parse(position);
    replaceFile(
      noticeCursorFile(projectRoot, cursor.session_id),
      Buffer.from(JSON.stringify(cursor)),
    );
  });
}
