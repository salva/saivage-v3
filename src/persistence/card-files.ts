import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspectDocument, InvalidDocumentError, selectedBody } from './selection-inspection.js';

import { summarizeChangedFields } from '../cards/status-api.js';
import type { NewChildCardInput } from '../cards/store-api.js';
import {
  cardIdSchema,
  cardIdSegments,
  cardParentId,
  cardStatusSchema,
  childCardId,
  nextCardSegment,
  uuidV4Schema,
  positiveSafeIntegerSchema,
} from '../schemas/index.js';
import {
  cardAgentSessionId,
  cardRecordSchema,
  cardNotificationSchema,
  valuesEqual,
  type CardNotification,
  type AgentName,
  type CardRecord,
  type RecordName,
  type RecordDefinition,
} from '../schemas/index.js';
import type { CompiledCardTypeWorkflow } from '../runtime/runtime-api.js';
import {
  initializeAuthoredRecord,
  initializeRepairAuthoredRecord,
} from './authored-record-files.js';
import { initializeConversation } from './conversation-file.js';
import {
  CARD_ARTIFACT_FORMAT_VERSION,
  cardArtifactSchema,
  cardTombstoneArtifactSchema,
  cardVersionArtifactSchema,
  cardVersionListEntry,
  cardVersionChangeSchema,
  cardHeadSchema,
  cardMailboxMessageSchema,
  ordinaryCardPayload,
  validateInitialCard,
  REPAIR_CARD_LOSS_SUMMARY,
  validateCardTransition,
  type CardArtifact,
  type CurrentCardSelection,
  type CardArtifactReference,
  type CardTombstoneArtifact,
  type CardVersionArtifact,
  type CardVersionChange,
  type CardVersionListEntry,
} from './canonical-card-artifacts.js';
import {
  readCanonicalBytes,
  readCanonicalBytesOrMissing,
  type CanonicalReadInstrumentation,
} from './growing-file.js';
import {
  cardChildrenRoot,
  cardConversationsRoot,
  cardNamespace,
  cardHeadFile,
  cardPreviousHeadFile,
  cardHistoryFile,
  cardHistoryRoot,
  cardMailboxFile,
  cardMailboxRoot,
  cardRecordsRoot,
  cardAcceptedRecordsRoot,
  globalAgentConversationsRoot,
  saivageAgentsRoot,
} from './layout.js';
import { publishHeadFile } from './publish-head.js';
import {
  publishFreshFile,
  type PublicationTemporaryIdFactory,
  type ReplacementFileIo,
} from './replace-file.js';

interface CanonicalLinkedCardHistoryProjection {
  readonly current: CardRecord;
  readonly tombstone: CardTombstoneArtifact | null;
  readonly rows: readonly CardArtifact[];
}

export type CardTargetRead<T> =
  | { readonly kind: 'found'; readonly value: T }
  | { readonly kind: 'card-not-found' };
export interface InitialProjectCardInput {
  readonly title: string;
  readonly bootstrap_content: string;
}
interface ActiveCardPathRead {
  readonly canonicalProjectRoot: string;
  readonly fold: CurrentCardSelection;
}
interface CommittedCardArtifactCatalog {
  readonly rows: readonly CardArtifact[];
  readonly versions: readonly CardVersionListEntry[];
  readonly head: CardArtifact;
  readonly current: CanonicalCardProjection;
}
interface ActiveCardTraversalRow {
  readonly card: CardRecord;
  readonly headId: string;
  readonly ordinary: { readonly entry_id: string; readonly version: number };
  readonly parentId: string | null;
  readonly activeChildrenCount: number;
  readonly relativeDepth: number;
  readonly activeDescendantCount: number;
}
export class CardSelectionInvalidError extends Error {}

/** GC projects only current traversal and content selections, never history admission. */
export function readWorkGcCard(projectRoot: string, cardId: string) {
  cardIdSchema.parse(cardId);
  const head = z
    .object({
      format_version: z.literal(1),
      kind: z.literal('card-head'),
      card_id: z.literal(cardId),
      ordinary: z.object({ entry_id: uuidV4Schema, version: positiveSafeIntegerSchema }),
      pending: z.array(uuidV4Schema),
    })
    .parse(parseJson(readCanonicalBytes(cardHeadFile(projectRoot, cardId))));
  if (new Set(head.pending).size !== head.pending.length)
    throw new Error('Ambiguous GC pending selection.');
  const artifact = z
    .object({
      format_version: z.literal(CARD_ARTIFACT_FORMAT_VERSION),
      kind: z.enum(['card-version', 'card-tombstone']),
      card_id: z.literal(cardId),
      entry_id: z.literal(head.ordinary.entry_id),
      version: z.literal(head.ordinary.version),
      card: z.unknown(),
    })
    .parse(
      parseJson(readCanonicalBytes(cardHistoryFile(projectRoot, cardId, head.ordinary.entry_id))),
    );
  if (artifact.kind === 'card-tombstone') {
    if (cardId === 'project') throw new Error('GC project cannot be tombstoned.');
    return null;
  }
  const card = z
    .object({
      id: z.literal(cardId),
      type: z.string().min(1),
      title: z.string(),
      status_text: z.string().nullable(),
      lifecycle: z.object({ status: cardStatusSchema }),
      child_membership: z.array(cardIdSchema),
    })
    .parse(artifact.card);
  if (
    new Set(card.child_membership).size !== card.child_membership.length ||
    card.child_membership.some((child) => cardParentId(child) !== cardId)
  )
    throw new Error('Ambiguous GC child membership.');
  return { ...card, pending: head.pending };
}

export function readWorkGcNotification(projectRoot: string, cardId: string, id: string): string {
  uuidV4Schema.parse(id);
  return z
    .object({
      format_version: z.literal(1),
      kind: z.literal('card-message'),
      card_id: z.literal(cardId),
      notification: z.object({ id: z.literal(id), content: z.string() }),
    })
    .parse(parseJson(readCanonicalBytes(cardMailboxFile(projectRoot, cardId, id)))).notification
    .content;
}

function readExactCard(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection {
  const path = cardHeadFile(projectRoot, cardId);
  return decodeCurrent(
    projectRoot,
    cardId,
    readCanonicalBytes(path, instrumentation),
    instrumentation,
  );
}

export class UnsupportedCardArtifactFormatError extends Error {
  constructor(cardId: string, version: number) {
    super(`Card '${cardId}' has unsupported card artifact format_version ${version}.`);
    this.name = 'UnsupportedCardArtifactFormatError';
  }
}

function readArtifact(
  projectRoot: string,
  cardId: string,
  reference: CardArtifactReference,
  instrumentation?: CanonicalReadInstrumentation,
  inspecting = false,
): CardArtifact {
  const path = cardHistoryFile(projectRoot, cardId, reference.entry_id);
  const artifact = selectedBody(
    path,
    inspecting,
    () => readCanonicalBytes(path, instrumentation),
    (bytes) => decodeArtifact(cardId, bytes),
  );
  if (
    artifact.card_id !== cardId ||
    artifact.entry_id !== reference.entry_id ||
    artifact.version !== reference.version
  )
    throw new CardSelectionInvalidError(
      `Card '${cardId}' history reference and document identity disagree.`,
    );
  return artifact;
}
function decodeArtifact(cardId: string, bytes: Buffer): CardArtifact {
  const document = parseJson(bytes);
  if (
    document !== null &&
    typeof document === 'object' &&
    'kind' in document &&
    (document.kind === 'card-version' || document.kind === 'card-tombstone') &&
    'format_version' in document &&
    typeof document.format_version === 'number' &&
    Number.isInteger(document.format_version) &&
    document.format_version !== CARD_ARTIFACT_FORMAT_VERSION
  )
    throw new UnsupportedCardArtifactFormatError(cardId, document.format_version);
  return cardArtifactSchema.parse(document);
}
function decodeHead(cardId: string, bytes: Buffer) {
  const selection = cardHeadSchema.parse(parseJson(bytes));
  if (selection.card_id !== cardId)
    throw new InvalidDocumentError(`Card '${cardId}' head owner mismatch.`);
  return selection;
}
function decodeCurrent(
  projectRoot: string,
  cardId: string,
  bytes: Buffer,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection {
  const selection = decodeHead(cardId, bytes);
  const head = readArtifact(projectRoot, cardId, selection.ordinary, instrumentation);
  return projectCurrent(cardId, selection, head);
}
function projectCurrent(
  cardId: string,
  selection: CurrentCardSelection['selection'],
  head: CardArtifact,
): CurrentCardSelection {
  const tombstone = head.kind === 'card-tombstone' ? head : null;
  if (
    tombstone &&
    (selection.version_seq !== tombstone.version ||
      selection.updated_at !== tombstone.committed_at ||
      selection.pending.length !== 0)
  )
    throw new CardSelectionInvalidError(`Card '${cardId}' invalid tombstone selection.`);
  if (selection.version_seq === head.version && selection.updated_at !== head.committed_at)
    throw new CardSelectionInvalidError(
      `Card '${cardId}' current time and selected history disagree.`,
    );
  let card: CardRecord;
  try {
    card =
      head.kind === 'card-tombstone'
        ? head.final_card
        : cardRecordSchema.parse({
            ...head.card,
            version_seq: selection.version_seq,
            updated_at: selection.updated_at,
            pending_notifications: selection.pending,
          });
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    throw new CardSelectionInvalidError(`Card '${cardId}' head projection is invalid.`, {
      cause: error,
    });
  }
  return { selection, head, current: { card, committed_at: selection.updated_at }, tombstone };
}

/** Prove ancestors and membership without attempting to consume the damaged target head. */
export function readCardRepairParent(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CardRecord | null {
  cardIdSchema.parse(cardId);
  if (cardId === 'project') return null;
  const parentId = cardParentId(cardId)!;
  const parent = readActiveCardFold(projectRoot, parentId, instrumentation);
  if (!parent || !parent.current.card.child_membership.includes(cardId))
    throw new Error(`Card '${cardId}' is not reached through strict parent membership.`);
  return parent.current.card;
}

/** Exact current/previous selector bytes plus only selected documents; no history discovery. */
export function inspectCardSelection(
  projectRoot: string,
  cardId: string,
  bytes: Buffer,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection {
  cardIdSchema.parse(cardId);
  const selection = inspectDocument({ kind: 'invalid-head' }, () => decodeHead(cardId, bytes));
  const head = readArtifact(projectRoot, cardId, selection.ordinary, instrumentation, true);
  const fold = projectCurrent(cardId, selection, head);
  for (const id of selection.pending)
    readNotification(projectRoot, cardId, id, instrumentation, true);
  return fold;
}

/** Fresh publication of the inspected payload, not rename/adoption of the previous inode. */
export function restoreCardSelection(
  projectRoot: string,
  cardId: string,
  selection: CurrentCardSelection['selection'],
  mode: 'initial' | 'replacement',
): void {
  cardIdSchema.parse(cardId);
  const head = cardHeadSchema.parse({ ...selection, head_id: randomUUID() });
  if (head.card_id !== cardId) throw new Error('Card repair owner mismatch.');
  publishHeadFile(
    cardHeadFile(projectRoot, cardId),
    cardPreviousHeadFile(projectRoot, cardId),
    jsonBytes(head),
    mode,
  );
}

export function inspectRepairSelectedChildren(
  projectRoot: string,
  fold: CurrentCardSelection,
  instrumentation?: CanonicalReadInstrumentation,
): CardRecord[] {
  if (fold.tombstone) return [];
  return fold.current.card.child_membership
    .map((id) => readExactCard(projectRoot, id, instrumentation))
    .filter((child) => !child.tombstone)
    .map((child) => child.current.card);
}

function readHistory(
  projectRoot: string,
  current: CurrentCardSelection,
  instrumentation?: CanonicalReadInstrumentation,
  stopAt?: number,
): CardArtifact[] {
  const rows: CardArtifact[] = [];
  let artifact = current.head;
  for (;;) {
    rows.push(artifact);
    if (stopAt !== undefined && artifact.version <= stopAt) break;
    const previous = artifact.predecessor;
    if (previous === null) break;
    const prior = readArtifact(projectRoot, artifact.card_id, previous, instrumentation);
    if (prior.kind !== 'card-version' || prior.version >= artifact.version)
      throw new Error(`Card '${artifact.card_id}' invalid predecessor linkage.`);
    if (artifact.kind === 'card-version')
      validateCardTransition(
        prior.card,
        artifact.card,
        artifact.change!,
        artifact.card_id,
        'history',
      );
    else if (
      !valuesEqual(ordinaryCardPayload(prior.card), ordinaryCardPayload(artifact.final_card))
    )
      throw new Error(
        `Card '${artifact.card_id}' tombstone ordinary payload differs from predecessor.`,
      );
    artifact = prior;
  }
  return rows.reverse();
}

export function readPendingCardNotifications(
  projectRoot: string,
  cardId: string,
): CardNotification[] {
  const current = readActiveCardFold(projectRoot, cardId);
  if (!current) throw new Error(`Card '${cardId}' does not exist.`);
  return current.selection.pending.map((id) => readNotification(projectRoot, cardId, id));
}
function readNotification(
  projectRoot: string,
  cardId: string,
  id: string,
  instrumentation?: CanonicalReadInstrumentation,
  inspecting = false,
): CardNotification {
  const path = cardMailboxFile(projectRoot, cardId, id);
  const message = selectedBody(
    path,
    inspecting,
    () => readCanonicalBytes(path, instrumentation),
    (bytes) => cardMailboxMessageSchema.parse(parseJson(bytes)),
  );
  if (message.card_id !== cardId || message.notification.id !== id)
    throw new CardSelectionInvalidError(
      `Card '${cardId}' mailbox reference and document identity disagree.`,
    );
  return message.notification;
}

function readRoot(
  projectRoot: string,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection | null {
  const path = cardHeadFile(projectRoot, 'project');
  const bytes = readCanonicalBytesOrMissing(path, instrumentation);
  if (bytes === null) return null;
  return decodeCurrent(projectRoot, 'project', bytes, instrumentation);
}

export type ReachedCardCheck = (cardId: string) => void;

function readLinkedCard(
  projectRoot: string,
  targetId: string,
  terminalTombstone: boolean,
  instrumentation?: CanonicalReadInstrumentation,
  checkReached?: ReachedCardCheck,
): CurrentCardSelection | null {
  const segments = cardIdSegments(targetId);
  let currentId = 'project';
  let current = readRoot(projectRoot, instrumentation);
  if (!current) return null;
  if (current.tombstone && segments.length > 0) return null;
  for (const [position, segment] of segments.entries()) {
    const nextId = childCardId(currentId, segment);
    if (!current.current.card.child_membership.includes(nextId)) return null;
    current = readExactCard(projectRoot, nextId, instrumentation);
    if (current.tombstone && position !== segments.length - 1) return null;
    currentId = nextId;
  }
  checkReached?.(targetId);
  return current.tombstone && !terminalTombstone ? null : current;
}

/** Exact committed path prefix only; never reads siblings or below an unreachable selection. */
export function readCanonicalLiveCardPath(projectRoot: string, targetId: string): string[] {
  const segments = cardIdSegments(targetId);
  let currentId = 'project';
  let current = readRoot(resolve(projectRoot));
  const reached: string[] = [];
  if (!current || current.tombstone) return reached;
  reached.push(currentId);
  for (const segment of segments) {
    const nextId = childCardId(currentId, segment);
    if (!current.current.card.child_membership.includes(nextId)) break;
    current = readExactCard(resolve(projectRoot), nextId);
    if (current.tombstone) break;
    reached.push(nextId);
    currentId = nextId;
  }
  return reached;
}

export function readActiveCardPath(
  projectRoot: string,
  targetId: string,
  instrumentation?: CanonicalReadInstrumentation,
  checkReached?: ReachedCardCheck,
): ActiveCardPathRead | null {
  cardIdSchema.parse(targetId);
  const realProjectRoot = resolve(projectRoot);
  const target = readLinkedCard(realProjectRoot, targetId, false, instrumentation, checkReached);
  return target ? { canonicalProjectRoot: realProjectRoot, fold: target } : null;
}

function readActiveCardFold(
  projectRoot: string,
  targetId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection | null {
  return readActiveCardPath(projectRoot, targetId, instrumentation)?.fold ?? null;
}
export function readCard(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CardRecord | null {
  return readActiveCardFold(projectRoot, cardId, instrumentation)?.current.card ?? null;
}
export interface CanonicalCardProjection {
  readonly card: CardRecord;
  readonly artifact: CardArtifact;
  readonly headId: string;
}
export interface CanonicalLinkedChildrenProjection {
  readonly parent: CanonicalCardProjection;
  readonly activeChildren: CanonicalCardProjection[];
}
export type CanonicalCardFileSlot = 'card' | RecordName;

function canonicalProjection(fold: CurrentCardSelection): CanonicalCardProjection {
  return { card: fold.current.card, artifact: fold.head, headId: fold.selection.head_id };
}
function readMembershipChildrenOfReached(
  realProjectRoot: string,
  parentId: string,
  parent: CurrentCardSelection,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection[] {
  if (parent.current.card.child_membership.length === 0) return [];
  return parent.current.card.child_membership.map((id) => {
    const segment = cardIdSegments(id).at(-1)!;
    if (childCardId(parentId, segment) !== id)
      throw new Error(`Card '${parentId}' has invalid direct child '${id}'.`);
    return readExactCard(realProjectRoot, id, instrumentation);
  });
}

function readCanonicalChildrenOfReached(
  realProjectRoot: string,
  parentId: string,
  parent: CurrentCardSelection,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection[] {
  const byId = new Map<string, CurrentCardSelection>();
  for (const child of readMembershipChildrenOfReached(
    realProjectRoot,
    parentId,
    parent,
    instrumentation,
  ))
    byId.set(child.current.card.id, child);
  return parent.current.card.active_child_order.flatMap((id) => {
    const child = byId.get(id);
    if (!child)
      throw new Error(`Card '${parentId}' has unresolved active child order member '${id}'.`);
    return child.tombstone ? [] : [child];
  });
}

export function readCanonicalCard(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CardTargetRead<CanonicalCardProjection> {
  const target = readActiveCardFold(projectRoot, cardId, instrumentation);
  return target
    ? { kind: 'found', value: canonicalProjection(target) }
    : { kind: 'card-not-found' };
}
export function readCanonicalCardHierarchy(
  projectRoot: string,
  parentId: string,
  instrumentation?: CanonicalReadInstrumentation,
  checkLiveTarget?: ReachedCardCheck,
): CardTargetRead<CanonicalLinkedChildrenProjection> {
  const reached = readActiveCardPath(projectRoot, parentId, instrumentation);
  if (!reached) return { kind: 'card-not-found' };
  checkLiveTarget?.(parentId);
  return {
    kind: 'found',
    value: {
      parent: canonicalProjection(reached.fold),
      activeChildren: readCanonicalChildrenOfReached(
        reached.canonicalProjectRoot,
        parentId,
        reached.fold,
        instrumentation,
      ).map(canonicalProjection),
    },
  };
}

export function readLinkedChildren(
  projectRoot: string,
  parentId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CardRecord[] {
  const result = readCanonicalCardHierarchy(projectRoot, parentId, instrumentation);
  if (result.kind === 'card-not-found')
    throw new Error(`Parent card '${parentId}' does not exist.`);
  return result.value.activeChildren.map(({ card }) => card);
}
function readCardArtifacts(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CurrentCardSelection {
  const fold = readActiveCardFold(projectRoot, cardId, instrumentation);
  if (!fold) throw new Error(`Card '${cardId}' does not exist.`);
  return fold;
}

function walkActivePreorder(
  realProjectRoot: string,
  root: CurrentCardSelection,
  instrumentation?: CanonicalReadInstrumentation,
): ActiveCardTraversalRow[] {
  const rows: ActiveCardTraversalRow[] = [];
  const visit = (fold: CurrentCardSelection, depth: number): number => {
    const children = readCanonicalChildrenOfReached(
      realProjectRoot,
      fold.current.card.id,
      fold,
      instrumentation,
    );
    const row: ActiveCardTraversalRow = {
      card: fold.current.card,
      headId: fold.selection.head_id,
      ordinary: fold.selection.ordinary,
      parentId: cardParentId(fold.current.card.id),
      activeChildrenCount: children.length,
      relativeDepth: depth,
      activeDescendantCount: 0,
    };
    rows.push(row);
    let descendants = 0;
    for (const child of children) descendants += 1 + visit(child, depth + 1);
    (row as { activeDescendantCount: number }).activeDescendantCount = descendants;
    return descendants;
  };
  visit(root, 0);
  return rows;
}

export function listActiveCardTraversal(
  projectRoot: string,
  instrumentation?: CanonicalReadInstrumentation,
): readonly ActiveCardTraversalRow[] {
  const realProjectRoot = resolve(projectRoot);
  const root = readRoot(realProjectRoot, instrumentation);
  if (!root) return [];
  return walkActivePreorder(realProjectRoot, root, instrumentation);
}
export function readActiveCardSubtree(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CardTargetRead<readonly ActiveCardTraversalRow[]> {
  const reached = readActiveCardPath(projectRoot, cardId, instrumentation);
  if (!reached) return { kind: 'card-not-found' };
  return {
    kind: 'found',
    value: walkActivePreorder(reached.canonicalProjectRoot, reached.fold, instrumentation),
  };
}

export function listCards(projectRoot: string): CardRecord[] {
  return listActiveCardTraversal(projectRoot).map(({ card }) => card);
}

export function readCanonicalLinkedCardHistoryTree(
  projectRoot: string,
  instrumentation?: CanonicalReadInstrumentation,
): readonly CanonicalLinkedCardHistoryProjection[] {
  return Object.freeze([...iterateCanonicalLinkedCardHistoryTree(projectRoot, instrumentation)]);
}

export function* iterateCanonicalLinkedCardHistoryTree(
  projectRoot: string,
  instrumentation?: CanonicalReadInstrumentation,
): Generator<CanonicalLinkedCardHistoryProjection> {
  const realProjectRoot = resolve(projectRoot);
  const root = readRoot(realProjectRoot, instrumentation);
  if (!root) return;
  function* visit(
    cardId: string,
    current: CurrentCardSelection,
  ): Generator<CanonicalLinkedCardHistoryProjection> {
    yield Object.freeze({
      current: current.current.card,
      tombstone: current.tombstone,
      rows: readHistory(realProjectRoot, current, instrumentation),
    });
    if (current.tombstone) return;
    for (const child of readMembershipChildrenOfReached(
      realProjectRoot,
      cardId,
      current,
      instrumentation,
    ))
      yield* visit(child.current.card.id, child);
  }
  yield* visit('project', root);
}

export function readCommittedCardArtifactCatalog(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
  checkReached?: ReachedCardCheck,
): CardTargetRead<CommittedCardArtifactCatalog> {
  cardIdSchema.parse(cardId);
  const fold = readLinkedCard(resolve(projectRoot), cardId, true, instrumentation, checkReached);
  const rows = fold ? readHistory(resolve(projectRoot), fold, instrumentation) : [];
  return fold
    ? {
        kind: 'found',
        value: Object.freeze({
          rows,
          versions: rows.map(cardVersionListEntry),
          head: fold.head,
          current: canonicalProjection(fold),
        }),
      }
    : { kind: 'card-not-found' };
}

type CardDiffValue = { readonly deleted: boolean; readonly card: CardRecord };
export function cardDiffValue(artifact: CardArtifact): CardDiffValue {
  return artifact.kind === 'card-version'
    ? { deleted: false, card: artifact.card }
    : { deleted: true, card: artifact.final_card };
}

export function readCommittedCardCurrent(
  projectRoot: string,
  cardId: string,
  instrumentation?: CanonicalReadInstrumentation,
): CardTargetRead<CanonicalCardProjection> {
  cardIdSchema.parse(cardId);
  const fold = readLinkedCard(resolve(projectRoot), cardId, true, instrumentation);
  return fold ? { kind: 'found', value: canonicalProjection(fold) } : { kind: 'card-not-found' };
}
export function readCommittedCardDiffSelection(
  projectRoot: string,
  cardId: string,
  pivots: { fromVersion: number; toVersion?: number | 'current' },
  instrumentation?: CanonicalReadInstrumentation,
  checkReached?: ReachedCardCheck,
):
  | CardTargetRead<{
      current: CanonicalCardProjection;
      from: number;
      to: number;
      fromArtifact: CardArtifact | null;
      toArtifact: CardArtifact | null;
    }>
  | { kind: 'invalid-pivots'; from: number; to: number } {
  cardIdSchema.parse(cardId);
  const fold = readLinkedCard(resolve(projectRoot), cardId, true, instrumentation, checkReached);
  if (!fold) return { kind: 'card-not-found' };
  const current = canonicalProjection(fold);
  const from = pivots.fromVersion;
  const to =
    typeof pivots.toVersion === 'number'
      ? pivots.toVersion
      : fold.tombstone
        ? fold.head.version
        : current.card.version_seq;
  if (from > to) return { kind: 'invalid-pivots', from, to };
  const rows = readHistory(resolve(projectRoot), fold, instrumentation, from);
  return {
    kind: 'found',
    value: {
      current,
      from,
      to,
      fromArtifact: rows.find((row) => row.version === from) ?? null,
      toArtifact:
        typeof pivots.toVersion === 'number'
          ? (rows.find((row) => row.version === to) ?? null)
          : fold.tombstone
            ? fold.head
            : null,
    },
  };
}
export function readCommittedCardVersion(
  projectRoot: string,
  cardId: string,
  version: number,
  instrumentation?: CanonicalReadInstrumentation,
  checkReached?: ReachedCardCheck,
): CardTargetRead<CardArtifact | null> {
  cardIdSchema.parse(cardId);
  const fold = readLinkedCard(resolve(projectRoot), cardId, true, instrumentation, checkReached);
  return fold
    ? {
        kind: 'found',
        value:
          readHistory(resolve(projectRoot), fold, instrumentation, version).find(
            (row) => row.version === version,
          ) ?? null,
      }
    : { kind: 'card-not-found' };
}

function prepareInitialCardDirectories(projectRoot: string, cardId: string): void {
  mkdirSync(cardHistoryRoot(projectRoot, cardId));
  mkdirSync(cardMailboxRoot(projectRoot, cardId));
  mkdirSync(cardRecordsRoot(projectRoot, cardId));
  mkdirSync(cardAcceptedRecordsRoot(projectRoot, cardId));
}

function publishInitialCardState(
  projectRoot: string,
  card: CardRecord,
  bootstrapContent: string,
  definitions: readonly RecordDefinition[],
  author: import('../schemas/index.js').RecordAuthor,
  temporary?: PublicationTemporaryIdFactory,
): void {
  const initialEntryId = randomUUID();
  for (const definition of definitions)
    initializeAuthoredRecord(
      projectRoot,
      card.id,
      definition,
      { entry_id: initialEntryId, version: 1 },
      author,
      definition.bootstrap ? bootstrapContent : undefined,
      temporary,
    );
  publishCardVersion(projectRoot, card, null, undefined, temporary, undefined, initialEntryId);
}

function initializeCardConversations(
  projectRoot: string,
  card: Pick<CardRecord, 'id'>,
  workflow: CompiledCardTypeWorkflow,
  temporary?: PublicationTemporaryIdFactory,
): void {
  const names = new Set<AgentName>();
  for (const state of workflow.states.values())
    if (
      state.kind === 'node' &&
      state.execution.kind === 'agent' &&
      state.execution.agent.session === 'card'
    )
      names.add(state.execution.agent.name);
  for (const name of names)
    initializeConversation(projectRoot, cardAgentSessionId(name, card.id), temporary);
}

function claimChildNamespace(projectRoot: string, parentId: string): string {
  const childrenPath = cardChildrenRoot(projectRoot, parentId);
  try {
    mkdirSync(childrenPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  let segment = nextCardSegment();
  for (;;) {
    const id = childCardId(parentId, segment);
    try {
      mkdirSync(cardNamespace(projectRoot, id));
      return id;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      segment = nextCardSegment(segment);
    }
  }
}

export function publishInitialChildCard(
  projectRoot: string,
  input: NewChildCardInput,
  workflow: CompiledCardTypeWorkflow,
  temporary?: PublicationTemporaryIdFactory,
): CardRecord {
  if (workflow.cardType !== input.type)
    throw new Error(
      `Compiled workflow '${workflow.cardType}' does not match child type '${input.type}'.`,
    );
  const id = claimChildNamespace(projectRoot, input.parent);
  if (cardParentId(id) !== input.parent)
    throw new Error(`Claimed card '${id}' does not belong to requested parent '${input.parent}'.`);
  const stamp = new Date().toISOString();
  const card = cardRecordSchema.parse({
    id,
    type: input.type,
    child_membership: [],
    active_child_order: [],
    title: input.title,
    created_by: input.created_by,
    created_at: stamp,
    updated_at: stamp,
    version_seq: 1,
    lifecycle: { status: 'backlog', result: null, error: null, completed_at: null },
    status_text: null,
    status_text_updated_at: null,
    git: null,
    pending_notifications: [],
  });
  const definitions = [...workflow.records.values()].map(
    (record): RecordDefinition => ({
      filename: record.name,
      format: record.format,
      schema: record.schema,
      bootstrap: record.bootstrap,
      declared: true,
    }),
  );
  mkdirSync(cardConversationsRoot(projectRoot, id));
  prepareInitialCardDirectories(projectRoot, id);
  initializeCardConversations(projectRoot, card, workflow, temporary);
  publishInitialCardState(
    projectRoot,
    card,
    input.bootstrap_content,
    definitions,
    input.bootstrap_author,
    temporary,
  );
  return card;
}

export function prepareInitialProjectDirectories(
  projectRoot: string,
  workflow: CompiledCardTypeWorkflow,
  temporary?: PublicationTemporaryIdFactory,
): void {
  if (workflow.cardType !== 'project')
    throw new Error('Initial project preparation requires the compiled project workflow.');
  mkdirSync(cardNamespace(projectRoot, 'project'));
  mkdirSync(cardConversationsRoot(projectRoot, 'project'));
  mkdirSync(saivageAgentsRoot(projectRoot));
  mkdirSync(globalAgentConversationsRoot(projectRoot));
  prepareInitialCardDirectories(projectRoot, 'project');
  initializeCardConversations(projectRoot, { id: 'project' }, workflow, temporary);
}

export function publishInitialProjectCard(
  projectRoot: string,
  input: InitialProjectCardInput,
  workflow: CompiledCardTypeWorkflow,
  git: CardRecord['git'],
  temporary?: PublicationTemporaryIdFactory,
): void {
  if (workflow.cardType !== 'project')
    throw new Error('Initial project publication requires the compiled project workflow.');
  if (input.bootstrap_content.trim().length === 0)
    throw new Error('Project bootstrap_content must contain non-whitespace Markdown.');
  const stamp = new Date().toISOString();
  const card = cardRecordSchema.parse({
    id: 'project',
    type: 'project',
    child_membership: [],
    active_child_order: [],
    title: input.title,
    created_by: 'runtime:bootstrap',
    created_at: stamp,
    updated_at: stamp,
    version_seq: 1,
    lifecycle: { status: 'backlog', result: null, error: null, completed_at: null },
    status_text: null,
    status_text_updated_at: null,
    git,
    pending_notifications: [],
  });
  const definitions = [...workflow.records.values()].map(
    (record): RecordDefinition => ({
      filename: record.name,
      format: record.format,
      schema: record.schema,
      bootstrap: record.bootstrap,
      declared: true,
    }),
  );
  publishInitialCardState(
    projectRoot,
    card,
    input.bootstrap_content,
    definitions,
    { kind: 'runtime', purpose: 'bootstrap' },
    temporary,
  );
}

const REPAIR_CARD_LOSS_RECORD =
  "# Generated card data discarded\n\nThis card's generated history, records and conversations were discarded under explicit repair. Original requirements and metadata are lost and should be replaced before further work. No prior completion or reviewer verdict is retained. Former children are unlinked and were not inspected; their count and content are unknown. Source files and global history were not erased. Consult the external repair report and preserved backup.\n\nRepair and startup launch no work. FAILED prevents direct activation while it remains FAILED, but is not an operator-only hold: after a later explicit Run of a healthy ancestor, its Planner may reopen this card to CHANGED and execute it with these placeholder requirements, without operator replacement. Replacing lost requirements first is recommended, not enforced.\n";

/** Called only after the separately consented six-root discard; children are never touched. */
export function publishDiscardedCard(
  projectRoot: string,
  cardId: string,
  workflow: CompiledCardTypeWorkflow,
): CardRecord {
  const stamp = new Date().toISOString();
  const card = cardRecordSchema.parse({
    id: cardId,
    type: workflow.cardType,
    child_membership: [],
    active_child_order: [],
    title: `Recovered card ${cardId} — data discarded`,
    created_by: 'runtime:repair',
    created_at: stamp,
    updated_at: stamp,
    version_seq: 1,
    lifecycle: {
      status: 'failed',
      result: { kind: 'runtime-failure', summary: REPAIR_CARD_LOSS_SUMMARY },
      error: REPAIR_CARD_LOSS_SUMMARY,
      completed_at: stamp,
    },
    status_text: null,
    status_text_updated_at: null,
    git: null,
    pending_notifications: [],
  });
  for (const path of [
    cardHistoryRoot(projectRoot, cardId),
    cardMailboxRoot(projectRoot, cardId),
    cardRecordsRoot(projectRoot, cardId),
    cardAcceptedRecordsRoot(projectRoot, cardId),
    cardConversationsRoot(projectRoot, cardId),
  ])
    mkdirSync(path);
  initializeCardConversations(projectRoot, card, workflow);
  const entryId = randomUUID();
  const status = workflow.records.get('status.md');
  const definitions: RecordDefinition[] = [...workflow.records.values()]
    .filter((record) => record.bootstrap || record.name === 'status.md')
    .map((record) => ({
      filename: record.name,
      format: record.format,
      schema: record.schema,
      bootstrap: record.bootstrap,
      declared: true,
    }));
  if (!status)
    definitions.push({
      filename: 'status.md',
      format: 'markdown',
      schema: 'authored-record.v1',
      bootstrap: false,
      declared: false,
    });
  for (const definition of definitions)
    initializeRepairAuthoredRecord(
      projectRoot,
      cardId,
      definition,
      { entry_id: entryId, version: 1 },
      REPAIR_CARD_LOSS_RECORD,
    );
  publishCardVersion(projectRoot, card, null, undefined, undefined, undefined, entryId);
  return card;
}

export function publishCardVersion(
  projectRoot: string,
  card: CardRecord,
  change: CardVersionChange | null,
  io?: ReplacementFileIo,
  temporary?: PublicationTemporaryIdFactory,
  notification?: CardNotification,
  initialEntryId?: string,
): CardVersionArtifact | null {
  const path = cardHeadFile(projectRoot, card.id);
  if (change === null) {
    card = cardRecordSchema.parse(card);
    validateInitialCard(card, path);
    const artifact = cardVersionArtifactSchema.parse({
      format_version: CARD_ARTIFACT_FORMAT_VERSION,
      kind: 'card-version',
      entry_id: initialEntryId ?? randomUUID(),
      card_id: card.id,
      version: 1,
      committed_at: card.created_at,
      card: ordinaryCardPayload(card),
      predecessor: null,
      change: null,
    });
    publishFreshFile(
      cardHistoryFile(projectRoot, card.id, artifact.entry_id),
      serializeArtifact(artifact),
      temporary,
      io,
    );
    publishHeadFile(
      path,
      cardPreviousHeadFile(projectRoot, card.id),
      jsonBytes(
        cardHeadSchema.parse({
          format_version: 1,
          kind: 'card-head',
          head_id: randomUUID(),
          card_id: card.id,
          version_seq: 1,
          updated_at: card.updated_at,
          ordinary: referenceOf(artifact),
          pending: [],
        }),
      ),
      'initial',
      temporary,
      io,
    );
    return artifact;
  }
  const fold = readExactCard(projectRoot, card.id);
  if (fold.tombstone) throw new Error(`Card '${card.id}' is terminal.`);
  card = cardRecordSchema.parse(card);
  change = cardVersionChangeSchema.parse(change);
  validateCardTransition(fold.current.card, card, change, path);
  if (change.kind === 'notification_enqueue' || change.kind === 'notification_remove') {
    if (change.kind === 'notification_enqueue') {
      const message = cardMailboxMessageSchema.parse({
        format_version: 1,
        kind: 'card-message',
        card_id: card.id,
        notification: cardNotificationSchema.parse(notification),
      });
      if (message.notification.id !== card.pending_notifications.at(-1))
        throw new Error(`Card '${card.id}' enqueued message identity mismatch.`);
      publishFreshFile(
        cardMailboxFile(projectRoot, card.id, message.notification.id),
        jsonBytes(message),
        temporary,
        io,
      );
    }
    publishHeadFile(
      path,
      cardPreviousHeadFile(projectRoot, card.id),
      jsonBytes(
        cardHeadSchema.parse({
          ...fold.selection,
          head_id: randomUUID(),
          version_seq: card.version_seq,
          updated_at: card.updated_at,
          pending: card.pending_notifications,
        }),
      ),
      'replacement',
      temporary,
      io,
    );
    return null;
  }
  const artifact = cardVersionArtifactSchema.parse({
    format_version: CARD_ARTIFACT_FORMAT_VERSION,
    kind: 'card-version',
    entry_id: change.entry_id,
    card_id: card.id,
    version: card.version_seq,
    committed_at: change.changed_at,
    card: ordinaryCardPayload(card),
    predecessor: fold.selection.ordinary,
    change: ordinaryChange(change),
  });
  publishFreshFile(
    cardHistoryFile(projectRoot, card.id, artifact.entry_id),
    serializeArtifact(artifact),
    temporary,
    io,
  );
  publishHeadFile(
    path,
    cardPreviousHeadFile(projectRoot, card.id),
    jsonBytes(
      cardHeadSchema.parse({
        ...fold.selection,
        head_id: randomUUID(),
        ordinary: referenceOf(artifact),
        version_seq: card.version_seq,
        updated_at: card.updated_at,
        pending: card.pending_notifications,
      }),
    ),
    'replacement',
    temporary,
    io,
  );
  return artifact;
}

export function publishCardTombstone(
  projectRoot: string,
  cardId: string,
  finalCard: CardRecord,
  change: CardVersionChange,
  io?: ReplacementFileIo,
  temporary?: PublicationTemporaryIdFactory,
): CardTombstoneArtifact {
  if (cardId === 'project') throw new Error('Cannot tombstone the project card.');
  const fold = readCardArtifacts(projectRoot, cardId);
  if (fold.tombstone) throw new Error(`Card '${cardId}' is terminal.`);
  if (!valuesEqual(fold.current.card, finalCard))
    throw new Error(`Card '${cardId}' tombstone final card must equal current.`);
  const artifact = cardTombstoneArtifactSchema.parse({
    format_version: CARD_ARTIFACT_FORMAT_VERSION,
    kind: 'card-tombstone',
    entry_id: change.entry_id,
    card_id: cardId,
    version: finalCard.version_seq + 1,
    committed_at: change.changed_at,
    prior_card_version: finalCard.version_seq,
    prior_updated_at: finalCard.updated_at,
    final_card: ordinaryCardPayload(finalCard),
    predecessor: fold.selection.ordinary,
    change,
  });
  publishFreshFile(
    cardHistoryFile(projectRoot, cardId, artifact.entry_id),
    serializeArtifact(artifact),
    temporary,
    io,
  );
  publishHeadFile(
    cardHeadFile(projectRoot, cardId),
    cardPreviousHeadFile(projectRoot, cardId),
    jsonBytes(
      cardHeadSchema.parse({
        ...fold.selection,
        head_id: randomUUID(),
        ordinary: referenceOf(artifact),
        version_seq: artifact.version,
        updated_at: artifact.committed_at,
        pending: [],
      }),
    ),
    'replacement',
    temporary,
    io,
  );
  return artifact;
}

function referenceOf(artifact: CardArtifact): CardArtifactReference {
  return { entry_id: artifact.entry_id, version: artifact.version };
}
function ordinaryChange(change: CardVersionChange): CardVersionChange {
  const changed_fields = change.changed_fields.filter((field) => field !== 'pending_notifications');
  return {
    ...change,
    changed_fields,
    change_summary:
      change.kind === 'status' || change.kind === 'terminal'
        ? summarizeChangedFields(changed_fields)
        : change.change_summary,
  };
}
function jsonBytes(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value) + '\n');
}
function parseJson(bytes: Buffer): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
function serializeArtifact(artifact: CardArtifact): Buffer {
  return jsonBytes(
    artifact.kind === 'card-version'
      ? { ...artifact, card: ordinaryCardPayload(artifact.card) }
      : { ...artifact, final_card: ordinaryCardPayload(artifact.final_card) },
  );
}
