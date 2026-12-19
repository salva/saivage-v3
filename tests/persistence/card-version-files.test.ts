import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { ZodError } from 'zod';
import { SelectionInspectionError } from '../../src/persistence/selection-inspection.js';
import { CardSelectionInvalidError } from '../../src/persistence/card-files.js';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { cardHeadFile, cardPreviousHeadFile, cardHistoryFile, cardMailboxFile } from '../../src/persistence/layout.js';
import { cardHeadSchema } from '../../src/persistence/canonical-card-artifacts.js';
import { inspectCardSelection, readCardRepairParent, restoreCardSelection, iterateCanonicalLinkedCardHistoryTree, readCommittedCardDiffSelection } from '../../src/persistence/card-files.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/publication-outcome.js';
import type { ReplacementFileIo } from '../../src/persistence/replace-file.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { CanonicalCardFilesReadModel } from '../../src/application/read-models/canonical-card-files-read-model.js';
import { buildContentPolicyReadModel } from '../../src/application/read-models/content-policy-read-model.js';
import { cardAgentSessionId, COMPACTION_SUMMARY_BLOCKED_SUMMARY, CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY } from '../../src/schemas/index.js';
import { cardGitFactsSchema, type CardGitFacts } from '../../src/schemas/git-source.js';
import { projectCardRecordForOutbound } from '../../src/application/read-models/card-outbound.js';

const roots: string[] = [];
afterEach(() => { jest.useRealTimers(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function fixture(io?: ReplacementFileIo) {
  const root = mkdtempSync(join(tmpdir(), 'saivage-card-head-')); roots.push(root); initProjectTree(root);
  const cards = new CardService(root, undefined, io);
  const child = cards.create({ type: 'code', parent: 'project', title: 'before', bootstrap_content: 'brief', created_by: 'analyst' });
  return { root, cards, child };
}
function head(root: string, id: string) { return cardHeadSchema.parse(JSON.parse(readFileSync(cardHeadFile(root, id), 'utf8'))); }
function notice() { return { id: randomUUID(), content: 'private mailbox body', created_at: '2026-10-02T00:00:00.000Z', source: 'analyst_correction' }; }
const io: ReplacementFileIo = { open: openSync, write: writeSync, fsync: fsyncSync, close: closeSync, rename: renameSync };

describe('card immutable history and pending-only mailbox', () => {
  it('distinguishes malformed selector bytes from an invalid current projection', () => {
    const { root, cards, child } = fixture();
    cards.setStatus(child.id, 'cancelled');
    const selected = head(root, child.id);
    const inspect = (delta: object) => inspectCardSelection(root, child.id, Buffer.from(JSON.stringify({ ...selected, ...delta })));
    expect(() => inspect({ head_id: 'bad' })).toThrow(SelectionInspectionError);
    expect(() => inspect({ pending: [randomUUID()] })).toThrow(CardSelectionInvalidError);
    for (const delta of [{ head_id: 'bad' }, { pending: [randomUUID()] }]) {
      expect(() => inspect(delta)).toThrow(expect.objectContaining({ cause: expect.any(ZodError) }));
    }
  });
  it('rejects invalid direct history and diff numbers before reading card files', () => {
    const { cards, child } = fixture();
    const onRead = jest.fn();
    for (const invalid of [0, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => cards.readCardVersion(child.id, invalid, { onRead })).toThrow();
      expect(() => cards.diffCardVersions(child.id, { fromVersion: invalid }, { onRead })).toThrow();
      expect(() => cards.diffCardVersions(child.id, { fromVersion: 1, toVersion: invalid }, { onRead })).toThrow();
    }
    expect(onRead).not.toHaveBeenCalled();
  });

  it('publishes runtime source facts strictly, retains tombstone provenance and rejects ownership changes', () => {
    const { root, cards, child } = fixture();
    expect(cards.read('project')!.git).toBeNull(); expect(child.git).toBeNull();
    // Schema/publication fixture, not an assertion that these OIDs are native effects.
    const oid = 'a'.repeat(40);
    const facts: CardGitFacts = { kind: 'child', branch_ref: 'refs/heads/private',
      parent: { branch_ref: 'refs/heads/main', observed_tip: oid }, base_oid: oid, observed_tip: oid,
      candidate: null, last_delivery: null, correction: null };
    const before = head(root, child.id);
    const published = cards.publishGitFacts(child.id, facts);
    expect(published.git).toEqual(facts);
    expect(head(root, child.id).head_id).not.toBe(before.head_id);
    expect(projectCardRecordForOutbound(published).git).toEqual(facts);
    expect(cards.readCardVersion(child.id, published.version_seq)).toMatchObject({ kind: 'found', value: { card: { git: facts }, change: { kind: 'git_source', changed_by_actor: 'runtime', changed_fields: ['git'] } } });
    expect(cards.publishGitFacts(child.id, facts).version_seq).toBe(published.version_seq);
    expect(() => cards.publishGitFacts(child.id, { ...facts, branch_ref: 'refs/heads/foreign' })).toThrow();
    expect(cardGitFactsSchema.safeParse({ ...facts, native_start: oid }).success).toBe(false);
    expect(cardGitFactsSchema.safeParse({ ...facts, approval: true }).success).toBe(false);
    const rootFacts: CardGitFacts = { ...facts, kind: 'root', policy_digest: 'b'.repeat(64) };
    cards.publishGitFacts('project', rootFacts);
    expect(() => cards.publishGitFacts('project', { ...rootFacts, policy_digest: 'c'.repeat(64) })).toThrow();
    expect(() => cards.publishGitFacts(child.id, rootFacts)).toThrow();
    cards.deleteSubtrees([child.id], 'analyst');
    const selected = head(root, child.id);
    const tombstone = JSON.parse(readFileSync(cardHistoryFile(root, child.id, selected.ordinary.entry_id), 'utf8'));
    expect(tombstone).toMatchObject({ format_version: 8, final_card: { git: facts } });
    const { git: _git, ...missing } = tombstone.final_card;
    writeFileSync(cardHistoryFile(root, child.id, selected.ordinary.entry_id), JSON.stringify({ ...tombstone, final_card: missing }));
    expect(() => cards.readCardVersion(child.id, selected.ordinary.version)).toThrow();
  });

  it('publishes a truthful runtime Git-blocked outcome without workflow or provider attribution', () => {
    const { cards, child } = fixture();
    cards.setStatus(child.id, 'running');
    const result = { kind: 'git-workflow-blocked' as const, step: 'enter' as const, invocation_id: randomUUID(), summary: 'Source entry refused.' };
    const published = cards.commitActivationOutcome(child.id,
      { status: 'blocked', result, summary: result.summary }, new Date().toISOString());
    expect(published.card.lifecycle).toMatchObject({ status: 'blocked', result, error: result.summary });
    expect(projectCardRecordForOutbound(published.card).lifecycle.result).toEqual(result);
    expect(cards.readCardVersion(child.id, published.card.version_seq)).toMatchObject({ kind: 'found', value: { change: { terminal_summary: { result_kind: 'git-workflow-blocked', content_policy: null } } } });
  });
  it.each(['card-version', 'card-tombstone'] as const)('publishes strict format8 %s bodies while selectors/messages remain format1', kind => {
    const { root, cards, child } = fixture();
    const message = notice(); cards.enqueueNotification(child.id, message);
    expect(JSON.parse(readFileSync(cardMailboxFile(root, child.id, message.id), 'utf8')).format_version).toBe(1);
    cards.removeNotifications(child.id, [message.id]);
    if (kind === 'card-tombstone') cards.deleteSubtrees([child.id], 'analyst');
    const selected = head(root, child.id); expect(selected.format_version).toBe(1);
    const path = cardHistoryFile(root, child.id, selected.ordinary.entry_id);
    const artifact = JSON.parse(readFileSync(path, 'utf8'));
    expect(artifact).toMatchObject({ format_version: 8, kind });
    const body = kind === 'card-version' ? artifact.card : artifact.final_card;
    expect(body).not.toHaveProperty('subtype'); expect(body).not.toHaveProperty('metadata');
    expect(body).not.toHaveProperty('priority'); expect(body).not.toHaveProperty('urgency');
    expect(cards.readCardVersion(child.id, artifact.version).kind).toBe('found');
    const files = new CanonicalCardFilesReadModel(() => cards).content(`.saivage/cards/project/children/a/card.json?v=${artifact.version}`);
    if (!('content' in files.body)) throw new Error('Expected historical Files body');
    expect(JSON.parse(files.body.content)).toMatchObject({ format_version: 8, kind });
     for (const format_version of [1, 2, 5, 6, 7]) {
       writeFileSync(path, JSON.stringify({ ...artifact, format_version }));
       expect(() => cards.read(child.id)).toThrow();
       expect(() => cards.readCardVersion(child.id, artifact.version)).toThrow();
     }
    for (const removed of [{ subtype: null }, { priority: 0 }, { urgency: 'normal' }, { depends_on: [] }]) {
      writeFileSync(path, JSON.stringify({ ...artifact, [kind === 'card-version' ? 'card' : 'final_card']: { ...body, ...removed } }));
      expect(() => cards.read(child.id)).toThrow();
      expect(() => cards.readCardVersion(child.id, artifact.version)).toThrow();
      expect(() => inspectCardSelection(root, child.id, readFileSync(cardHeadFile(root, child.id)))).toThrow();
    }
  });

  it('rejects a selected standalone illegal format-8 change without reading the predecessor', () => {
    const { root, cards, child } = fixture();
    cards.editCard(child.id, { title: '更新' });
    const selectorPath = cardHeadFile(root, child.id);
    const selected = head(root, child.id);
    const artifactPath = cardHistoryFile(root, child.id, selected.ordinary.entry_id);
    const artifact = JSON.parse(readFileSync(artifactPath, 'utf8'));
    expect(artifact).toMatchObject({ format_version: 8, card: { title: '更新' }, change: { changed_fields: ['title'] } });
    const predecessorPath = cardHistoryFile(root, child.id, artifact.predecessor.entry_id);
    const predecessor = JSON.parse(readFileSync(predecessorPath, 'utf8'));
    writeFileSync(predecessorPath, JSON.stringify({ ...predecessor, format_version: 7 }));
    expect(cards.read(child.id)?.title).toBe('更新');
    expect(() => cards.readCardVersion(child.id, artifact.predecessor.version)).toThrow(/unsupported card artifact format_version 7/);
    writeFileSync(artifactPath, JSON.stringify({
      ...artifact, change: { ...artifact.change, changed_fields: ['depends_on'] },
    }));
    expect(() => cards.read(child.id)).toThrow(/changed_fields/);
    const reads: string[] = [];
    expect(() => inspectCardSelection(root, child.id, readFileSync(selectorPath), {
      onRead: (path) => reads.push(path),
    })).toThrow(/changed_fields/);
    expect(reads).toEqual([artifactPath]);
  });

  it.each(['blocked', 'failed'] as const)('keeps title no-op and real-edit lifecycle semantics for %s cards', status => {
    const { root, cards, child } = fixture();
    cards.setStatus(child.id, 'running');
    cards.commitActivationOutcome(child.id, { status, summary: 'prior result', result: workflowResult(status === 'blocked' ? 'BLOCKED' : 'FAILED', 'prior result') }, new Date().toISOString());
    const before = readFileSync(cardHeadFile(root, child.id));
    const version = cards.read(child.id)!.version_seq;
    cards.editCard(child.id, { title: child.title });
    cards.editCard(child.id, {});
    expect(readFileSync(cardHeadFile(root, child.id))).toEqual(before);
    const edited = cards.editCard(child.id, { title: 'new title' });
    expect(edited).toMatchObject({ title: 'new title', version_seq: version + 2, lifecycle: { status: 'changed', result: null, error: null, completed_at: null } });
    expect(cards.readCardVersion(child.id, version + 1)).toMatchObject({ kind: 'found', value: { change: { kind: 'status', changed_fields: ['lifecycle'] } } });
    expect(cards.readCardVersion(child.id, edited.version_seq)).toMatchObject({ kind: 'found', value: { change: { kind: 'update', changed_fields: ['title'] } } });
  });

  it.each(['priority', 'urgency'])('rejects removed %s in consumed update grammar', field => {
    const { root, cards, child } = fixture();
    cards.editCard(child.id, { title: 'new title' });
    const path = cardHistoryFile(root, child.id, head(root, child.id).ordinary.entry_id);
    const artifact = JSON.parse(readFileSync(path, 'utf8'));
    artifact.change.changed_fields = [field];
    writeFileSync(path, JSON.stringify(artifact));
    expect(() => cards.listCardVersions(child.id)).toThrow();
  });

  it('rejects an old reached predecessor and previous selection without proactively reading history', () => {
    const { root, cards, child } = fixture();
    const first = head(root, child.id); const path = cardHistoryFile(root, child.id, first.ordinary.entry_id);
    const artifact = JSON.parse(readFileSync(path, 'utf8'));
    cards.editCard(child.id, { title: 'current' });
    writeFileSync(path, JSON.stringify({ ...artifact, format_version: 6 }));
    expect(cards.read(child.id)?.title).toBe('current');
    expect(() => cards.readCardVersion(child.id, 1)).toThrow();
    expect(() => inspectCardSelection(root, child.id, readFileSync(cardPreviousHeadFile(root, child.id)))).toThrow();
  });

  it.each(['replacement', 'initial'] as const)('inspects one previous card selection and fresh-publishes it in explicit %s mode without history traversal', mode => {
    const { root, cards, child } = fixture(); cards.editCard(child.id, {title:'second'}); cards.editCard(child.id, {title:'third'});
    const path = cardHeadFile(root, child.id); const prev = cardPreviousHeadFile(root, child.id);
    const candidateBytes = readFileSync(prev); const reads: string[] = [];
    const candidate = inspectCardSelection(root, child.id, candidateBytes, {onRead:p=>reads.push(p)});
    expect(reads).toEqual([cardHistoryFile(root, child.id, candidate.selection.ordinary.entry_id)]);
    expect(candidate.current.card.title).toBe('second');
    const before = readFileSync(path); const artifactBefore = readFileSync(reads[0]!);
    // Replacement corruption must not damage the still-valid hardlinked candidate inode.
    unlinkSync(path); if (mode === 'replacement') writeFileSync(path, 'corrupt current selector');
    expect(readCardRepairParent(root, child.id)?.id).toBe('project');
    restoreCardSelection(root, child.id, candidate.selection, mode);
    expect(cards.read(child.id)?.title).toBe('second');
    expect(head(root, child.id)).toEqual({...candidate.selection, head_id:expect.any(String)});
    expect(head(root, child.id).head_id).not.toBe(candidate.selection.head_id);
    expect(readFileSync(reads[0]!)).toEqual(artifactBefore);
    if (mode === 'replacement') expect(readFileSync(prev, 'utf8')).toBe('corrupt current selector');
    else expect(existsSync(prev)).toBe(false);
    expect(readFileSync(path)).not.toEqual(before);
  });
  it('rejects a queue-only previous candidate selecting the same broken artifact and validates exact pending bodies', () => {
    const { root, cards, child } = fixture(); const message = notice(); cards.enqueueNotification(child.id, message); cards.editCard(child.id, {title:'new'});
    const candidateBytes = readFileSync(cardPreviousHeadFile(root, child.id));
    expect(inspectCardSelection(root, child.id, candidateBytes).selection.pending).toEqual([message.id]);
    writeFileSync(cardMailboxFile(root, child.id, message.id), '{bad');
    expect(() => inspectCardSelection(root, child.id, candidateBytes)).toThrow();
    cards.removeNotifications(child.id, [message.id]);
    const queuedCandidate = readFileSync(cardPreviousHeadFile(root, child.id));
    const selected = head(root, child.id);
    writeFileSync(cardHistoryFile(root, child.id, selected.ordinary.entry_id), '{bad');
    expect(() => inspectCardSelection(root, child.id, queuedCandidate)).toThrow();
    expect(() => readCardRepairParent(root, 'card-z')).toThrow(/membership/);
  });
  it('maintains the whole previous head for ordinary, queue, lifecycle and tombstone publications with fresh IDs', () => {
    const { root, cards, child } = fixture(); const path = cardHeadFile(root, child.id); const previous = cardPreviousHeadFile(root, child.id);
    expect(existsSync(previous)).toBe(false);
    const message = notice();
    for (const publish of [() => cards.editCard(child.id, {title:'new'}), () => cards.enqueueNotification(child.id, message), () => cards.removeNotifications(child.id, [message.id]), () => cards.setStatus(child.id, 'running'), () => cards.stopRunning(child.id), () => cards.deleteSubtrees([child.id], 'analyst')]) {
      const before = readFileSync(path); const inode = statSync(path).ino;
      const id = head(root, child.id).head_id;
      publish();
      expect(statSync(previous).ino).toBe(inode);
      expect(readFileSync(previous)).toEqual(before);
      expect(head(root, child.id).head_id).not.toBe(id);
    }
  });
  it('never consumes previous bytes in current/history reads or falls back when current is invalid', () => {
    const { root, cards, child } = fixture(); cards.editCard(child.id, { title:'new' });
    const previous = cardPreviousHeadFile(root, child.id); writeFileSync(previous, 'not a head');
    const reads: string[] = [];
    expect(cards.getCardDetail(child.id, {onRead:path=>reads.push(path)}).kind).toBe('found');
    expect(cards.listCardVersions(child.id, {onRead:path=>reads.push(path)}).kind).toBe('found');
    expect(reads).not.toContain(previous);
    const selected = head(root, child.id); const {head_id: _id, ...missingId} = selected;
    writeFileSync(cardHeadFile(root, child.id), JSON.stringify(missingId));
    expect(() => cards.read(child.id)).toThrow();
  });
  function sparseFixture() {
    const value = fixture(); const { cards, child } = value;
    for (const title of ['four', 'seven']) {
      const message = notice(); cards.enqueueNotification(child.id, message); cards.removeNotifications(child.id, [message.id]);
      cards.editCard(child.id, { title });
    }
    cards.editCard(child.id, { title: 'eight' });
    const paths = new Map<number, string>();
    for (const version of [1, 4, 7, 8]) {
      const selected = cards.readCardVersion(child.id, version);
      if (selected.kind !== 'found') throw new Error('Missing test version.');
      paths.set(version, cardHistoryFile(value.root, child.id, selected.value.entry_id));
    }
    return { ...value, paths };
  }
  it('selects numeric pairs with one bounded predecessor traversal and exact provenance', () => {
    const { cards, child, paths } = sparseFixture(); const reads: string[] = [];
    const result = cards.diffCardVersions(child.id, { fromVersion: 4, toVersion: 8 }, { onRead: path => reads.push(path) });
    for (const id of ['project', child.id]) expect(reads.filter(path => path === cardHeadFile(cards.projectRoot, id))).toHaveLength(1);
    expect(result).toMatchObject({ kind: 'found', fromArtifact: { version: 4, card: { title: 'four' } }, toArtifact: { version: 8, card: { title: 'eight' } }, target: { kind: 'version', version: 8 } });
    for (const version of [4, 7]) expect(reads.filter(path => path === paths.get(version))).toHaveLength(1);
    expect(reads).not.toContain(paths.get(1));
  });
  it('consumes the selected head even for above-head pivots and no predecessor', () => {
    const { root, child, paths } = sparseFixture(); const reads: string[] = [];
    expect(readCommittedCardDiffSelection(root, child.id, { fromVersion: 9, toVersion: 10 }, { onRead: path => reads.push(path) })).toMatchObject({ kind: 'found', value: { fromArtifact: null, toArtifact: null } });
    expect(reads.filter(path => path === paths.get(8))).toHaveLength(1);
    for (const version of [1, 4, 7]) expect(reads).not.toContain(paths.get(version));
    writeFileSync(paths.get(8)!, '{broken');
    expect(() => readCommittedCardDiffSelection(root, child.id, { fromVersion: 9, toVersion: 10 })).toThrow();
  });
  it.each([
    [4, 4, { kind: 'found', fromArtifact: { version: 4 }, toArtifact: { version: 4 } }],
    [5, 8, { kind: 'version-not-found', version: 5, side: 'from' }],
    [4, 6, { kind: 'version-not-found', version: 6, side: 'to' }],
    [5, 6, { kind: 'version-not-found', version: 5, side: 'from' }],
    [8, 4, { kind: 'invalid-pivots', from: 8, to: 4 }],
    [9, 10, { kind: 'version-not-found', version: 9, side: 'from' }],
    [4, 10, { kind: 'version-not-found', version: 10, side: 'to' }],
  ])('preserves numeric pivot semantics for %s → %s', (fromVersion, toVersion, expected) => {
    const { cards, child } = sparseFixture();
    expect(cards.diffCardVersions(child.id, { fromVersion: fromVersion as number, toVersion: toVersion as number })).toMatchObject(expected);
  });
  it.each(['missing', 'malformed', 'link', 'transition'] as const)('rejects a reached %s intermediate before reporting a gap', fault => {
    const { cards, child, paths } = sparseFixture(); const path = paths.get(7)!;
    if (fault === 'missing') unlinkSync(path);
    else if (fault === 'malformed') writeFileSync(path, '{broken');
    else { const stored = JSON.parse(readFileSync(path, 'utf8')); if (fault === 'link') stored.predecessor.version = 2; else stored.card.created_at = '2020-01-01T00:00:00.000Z'; writeFileSync(path, JSON.stringify(stored)); }
    expect(() => cards.diffCardVersions(child.id, { fromVersion: 5, toVersion: 6 })).toThrow();
  });
  it('does not open below exact or sparse-gap stopping artifacts but rejects that artifact when reached', () => {
    const { cards, child, paths } = sparseFixture(); writeFileSync(paths.get(1)!, '{broken');
    expect(cards.diffCardVersions(child.id, { fromVersion: 4, toVersion: 8 }).kind).toBe('found');
    expect(cards.diffCardVersions(child.id, { fromVersion: 5, toVersion: 8 })).toEqual({ kind: 'version-not-found', version: 5, side: 'from' });
    expect(() => cards.diffCardVersions(child.id, { fromVersion: 2, toVersion: 8 })).toThrow();
  });
  function refuse(cards: CardService, id: string, marker: string, settledAt: string) {
    cards.setStatus(id, 'running');
    const evidence = { session_id: cardAgentSessionId('executor', id), marker_id: marker, evidence_url: `/evidence/${marker}` };
    const summary = CONTENT_POLICY_REFUSAL_BLOCKED_SUMMARY;
    const { artifact } = cards.commitActivationOutcome(id, {
      status: 'blocked', summary, result: { kind: 'content-policy-refusal', summary, ...evidence },
    }, settledAt);
    return { version: artifact.version, locator: { card_id: id, ...evidence, blocked_at: settledAt } };
  }

  function expectSummary(root: string, refusal_high_water: number, latest: ReturnType<typeof refuse>['locator'] | null) {
    const expectedReads: string[] = [];
    Array.from(iterateCanonicalLinkedCardHistoryTree(root, { onRead: path => expectedReads.push(path) }));
    const reads: string[] = [];
    expect(buildContentPolicyReadModel(root, { onRead: path => reads.push(path) })).toStrictEqual({ refusal_high_water, latest });
    expect(reads).toEqual(expectedReads);
    return reads;
  }

  it('orders retained refusals by settlement time, card ID and artifact version without opening cleared mail', () => {
    const { root, cards, child } = fixture();
    expectSummary(root, 0, null);
    const message = notice();
    cards.enqueueNotification(child.id, message);
    const settledAt = new Date().toISOString();
    const first = refuse(cards, child.id, 'first', settledAt);
    const mailbox = cardMailboxFile(root, child.id, message.id);
    writeFileSync(mailbox, 'forgotten invalid bytes');
    cards.setStatus(child.id, 'changed');
    expect(expectSummary(root, 1, first.locator)).not.toContain(mailbox);

    const second = refuse(cards, child.id, 'second', settledAt);
    expect(second.version).toBeGreaterThan(first.version);
    expectSummary(root, 2, second.locator);
    const project = refuse(cards, 'project', 'project', settledAt);
    expect(second.version).toBeGreaterThan(project.version);
    expectSummary(root, 3, project.locator);

    cards.setStatus(child.id, 'changed');
    const later = refuse(cards, child.id, 'later', new Date(Date.parse(settledAt) + 1000).toISOString());
    expectSummary(root, 4, later.locator);
  });

  it('counts refusal history at a reached tombstone but not below it', () => {
    const { root, cards } = fixture();
    const goal = cards.create({ type: 'goal', parent: 'project', title: 'Goal', bootstrap_content: 'Plan', created_by: 'analyst' });
    const leaf = cards.create({ type: 'code', parent: goal.id, title: 'Leaf', bootstrap_content: 'Execute', created_by: 'planner' });
    const goalRefusal = refuse(cards, goal.id, 'goal', '2026-12-14T12:00:00.000Z');
    const leafRefusal = refuse(cards, leaf.id, 'leaf', '2026-12-14T12:00:01.000Z');
    expectSummary(root, 2, leafRefusal.locator);
    cards.deleteSubtrees([goal.id], 'analyst');
    expect(expectSummary(root, 1, goalRefusal.locator)).not.toContain(cardHeadFile(root, leaf.id));
  });

  it('rejects a corrupt child predecessor even after finding a project refusal', () => {
    const { root, cards, child } = fixture();
    const project = refuse(cards, 'project', 'project', new Date().toISOString());
    const predecessor = cardHistoryFile(root, child.id, head(root, child.id).ordinary.entry_id);
    cards.editCard(child.id, { title: 'current' });
    expectSummary(root, 1, project.locator);
    writeFileSync(predecessor, '{broken');
    expect(cards.read(child.id)?.title).toBe('current');
    const reads: string[] = [];
    expect(() => buildContentPolicyReadModel(root, { onRead: path => reads.push(path) })).toThrow();
    expect(reads).toContain(predecessor);
  });

  it('retains strict compaction-summary BLOCKED result and ordinary reopening without inventing policy evidence', () => {
    const { root, cards, child } = fixture(); cards.setStatus(child.id, 'running');
    cards.commitActivationOutcome(child.id, { status: 'blocked', summary: COMPACTION_SUMMARY_BLOCKED_SUMMARY,
      result: { kind: 'compaction-summary-blocked', summary: COMPACTION_SUMMARY_BLOCKED_SUMMARY, session_id: `agent:executor:${child.id}`, summary_input_id: randomUUID() } }, new Date().toISOString());
    expect(cards.readCardVersion(child.id, 3)).toMatchObject({ kind: 'found', value: { card: { lifecycle: { status: 'blocked', result: { kind: 'compaction-summary-blocked' } } }, change: { terminal_summary: { content_policy: null } } } });
    expectSummary(root, 0, null);
    cards.setStatus(child.id, 'running'); expect(cards.read(child.id)).toMatchObject({ lifecycle: { status: 'running', result: null } });
  });
  it('projects Files current revision and retained history separately without physical mailbox/history paths', () => {
    const { root, cards, child } = fixture(); const files = new CanonicalCardFilesReadModel(() => cards);
    const path = '.saivage/cards/project/children/a/card.json'; const historical = files.content(`${path}?v=1`);
    const message = notice(); cards.enqueueNotification(child.id, message); cards.removeNotifications(child.id, [message.id]);
    const current = files.content(path); expect(current).toMatchObject({ body: { version: 3 } });
    expect(current.body).toHaveProperty('content');
    if ('content' in current.body) {
      expect(JSON.parse(current.body.content)).toMatchObject({ kind: 'card-current', version_seq: 3, history_version: 1, card: { version_seq: 3 } });
      expect(current.body.content).not.toContain(message.content); expect(current.body.content).not.toContain('pending');
      const listing = files.list('.saivage/cards/project/children/a');
      expect(listing).toMatchObject({ body: { files: expect.arrayContaining([expect.objectContaining({ name: 'card.json', size: Buffer.byteLength(current.body.content), modifiedAt: cards.read(child.id)!.updated_at })]) } });
      if ('files' in listing.body) expect(listing.body.files.map(file => file.name)).not.toEqual(expect.arrayContaining(['mailbox', 'card-history', 'card-head.json']));
    }
    expect(files.content(`${path}?v=1`)).toEqual(historical);
    expect(files.content(`${path}?v=2`)).toMatchObject({ statusCode: 404, body: { error: 'workspace_historical_version_not_found' } });
  });
  it('keeps current queue revisions distinct from sparse immutable history and tagged diffs', () => {
    const { root, cards, child } = fixture(); const initial = head(root, child.id);
    const path = cardHistoryFile(root, child.id, initial.ordinary.entry_id); const bytes = readFileSync(path);
    const message = notice(); cards.enqueueNotification(child.id, message);
    expect(cards.read(child.id)).toMatchObject({ version_seq: 2, pending_notifications: [message.id] });
    expect(cards.readPendingNotifications(child.id)).toEqual([message]);
    expect(head(root, child.id)).toMatchObject({ ordinary: initial.ordinary, pending: [message.id], version_seq: 2 });
    expect(readFileSync(cardHeadFile(root, child.id), 'utf8')).not.toContain(message.content);
    cards.removeNotifications(child.id, [message.id]);
    expect(cards.read(child.id)).toMatchObject({ version_seq: 3, pending_notifications: [] });
    expect(cards.listCardVersions(child.id)).toMatchObject({ kind: 'found', value: [{ version: 1 }] });
    const currentDiff = cards.diffCardVersions(child.id, { fromVersion: 1, toVersion: 'current' });
    expect(currentDiff).toMatchObject({ kind: 'found', target: { kind: 'current', version_seq: 3, history_version: 1 }, toArtifact: null });
    cards.editCard(child.id, { title: 'after' });
    expect(cards.listCardVersions(child.id)).toMatchObject({ kind: 'found', value: [{ version: 1 }, { version: 4 }] });
    expect(cards.readCardVersion(child.id, 4)).toMatchObject({ kind: 'found', value: { predecessor: initial.ordinary, card: { version_seq: 4, pending_notifications: [] } } });
    for (const version of [2, 3]) expect(cards.readCardVersion(child.id, version)).toEqual({ kind: 'version-not-found', version });
    expect(readFileSync(path)).toEqual(bytes);
    const stored = JSON.parse(readFileSync(cardHistoryFile(root, child.id, head(root, child.id).ordinary.entry_id), 'utf8'));
    for (const field of ['pending_notifications', 'version_seq', 'updated_at']) expect(stored.card).not.toHaveProperty(field);
    expect(cards.diffCardVersions(child.id, { fromVersion: 1, toVersion: 4 })).toMatchObject({ kind: 'found', target: { kind: 'version', version: 4 } });
    expect(new CardService(root).read(child.id)).toMatchObject({ version_seq: 4, title: 'after' });
  });

  it('rejects a missing card at pending notification consumption', () => {
    const { cards } = fixture();
    expect(() => cards.readPendingNotifications('card-z')).toThrow();
  });

  it('reads message bodies only on consumption and removes only exact selected IDs', () => {
    const { root, cards, child } = fixture(); const first = notice(); const later = { ...first, id: randomUUID() };
    cards.enqueueNotification(child.id, first); const selected = cards.readPendingNotifications(child.id);
    cards.enqueueNotification(child.id, later); cards.removeNotifications(child.id, selected.map(item => item.id));
    expect(cards.readPendingNotifications(child.id)).toEqual([later]);
    writeFileSync(cardMailboxFile(root, child.id, first.id), 'forgotten malformed data');
    expect(cards.listCardVersions(child.id)).toMatchObject({ kind: 'found', value: [{ version: 1 }] });
    writeFileSync(cardMailboxFile(root, child.id, later.id), 'malformed selected body');
    expect(cards.read(child.id)).toMatchObject({ pending_notifications: [later.id] });
    expect(() => cards.readPendingNotifications(child.id)).toThrow();
  });

  it.each(['notification', 'owner', 'missing'] as const)('rejects a selected message %s mismatch at actual consumption', fault => {
    const { root, cards, child } = fixture(); const message = notice(); cards.enqueueNotification(child.id, message);
    const path = cardMailboxFile(root, child.id, message.id);
    if (fault === 'missing') unlinkSync(path);
    else { const stored = JSON.parse(readFileSync(path, 'utf8')); if (fault === 'owner') stored.card_id = 'project'; else stored.notification.id = randomUUID(); writeFileSync(path, JSON.stringify(stored)); }
    expect(() => cards.readPendingNotifications(child.id)).toThrow();
  });

  it('refuses invalid IDs, duplicate selection and exact collision with a forgotten message', () => {
    const { root, cards, child } = fixture(); const message = notice();
    expect(() => cards.enqueueNotification(child.id, { ...message, id: `change:${message.id}` })).toThrow();
    cards.enqueueNotification(child.id, message); expect(() => cards.enqueueNotification(child.id, message)).toThrow();
    const selected = head(root, child.id); writeFileSync(cardHeadFile(root, child.id), JSON.stringify({ ...selected, pending: [message.id, message.id] }));
    expect(() => cards.read(child.id)).toThrow(); writeFileSync(cardHeadFile(root, child.id), JSON.stringify(selected));
    cards.removeNotifications(child.id, [message.id]); const before = readFileSync(cardHeadFile(root, child.id));
    writeFileSync(cardMailboxFile(root, child.id, message.id), 'unreferenced invalid bytes');
    expect(() => cards.enqueueNotification(child.id, message)).toThrow('already published');
    expect(readFileSync(cardHeadFile(root, child.id))).toEqual(before);
    expect(readFileSync(cardMailboxFile(root, child.id, message.id), 'utf8')).toBe('unreferenced invalid bytes');
  });

  it.each(['done', 'failed', 'blocked', 'cancelled'] as const)('jointly publishes %s lifecycle and empty selection without retaining pending history', status => {
    const { root, cards, child } = fixture(); const message = notice(); cards.enqueueNotification(child.id, message);
    cards.setStatus(child.id, 'running'); cards.stopRunning(child.id);
    expect(cards.readPendingNotifications(child.id)).toEqual([message]); cards.activateStopped(child.id);
    if (status === 'cancelled') cards.setStatus(child.id, status);
    else cards.commitActivationOutcome(child.id, { status, summary: 'settled', result: workflowResult(status === 'done' ? 'DONE' : status === 'failed' ? 'FAILED' : 'BLOCKED', 'settled') }, new Date().toISOString());
    expect(head(root, child.id).pending).toEqual([]);
    expect(cards.read(child.id)).toMatchObject({ lifecycle: { status }, pending_notifications: [] });
    const catalog = cards.listCardVersions(child.id); expect(catalog.kind).toBe('found');
    if (catalog.kind === 'found') for (const item of catalog.value) {
      const version = cards.readCardVersion(child.id, item.version); expect(version).toMatchObject({ kind: 'found', value: { card: { pending_notifications: [] } } });
      if (item.change) expect(item.change.changed_fields).not.toContain('pending_notifications');
    }
    if (status === 'blocked') { cards.enqueueNotification(child.id, notice()); expect(cards.readPendingNotifications(child.id)).toHaveLength(1); }
  });

  it('retains pre-delete mutation metadata and ordinary predecessor after queue-only changes', () => {
    const { root, cards, child } = fixture(); const initial = head(root, child.id).ordinary;
    const message = notice(); cards.enqueueNotification(child.id, message); cards.removeNotifications(child.id, [message.id]); const prior = cards.read(child.id)!;
    cards.deleteSubtrees([child.id]);
    expect(cards.read(child.id)).toBeNull(); expect(cards.read('project')!.child_membership).toContain(child.id);
    expect(cards.readCardVersion(child.id, 4)).toMatchObject({ kind: 'found', value: { kind: 'card-tombstone', predecessor: initial, prior_card_version: 3, prior_updated_at: prior.updated_at, final_card: { version_seq: 3, updated_at: prior.updated_at } } });
    expect(head(root, child.id)).toMatchObject({ version_seq: 4, pending: [] });
    expect(cards.diffCardVersions(child.id, { fromVersion: 1, toVersion: 'current' })).toMatchObject({ kind: 'found', target: { kind: 'version', version: 4 }, toArtifact: { kind: 'card-tombstone' } });
    expect(cards.diffCardVersions(child.id, { fromVersion: 1, toVersion: 4 })).toMatchObject({ kind: 'found', target: { kind: 'version', version: 4 }, toArtifact: { kind: 'card-tombstone' } });
    expect([...iterateCanonicalLinkedCardHistoryTree(root)].at(-1)!.tombstone).not.toBeNull();
  });

  it('current consumption does not preflight retained ancestors, while history rejects missing or nondecreasing links', () => {
    const { root, cards, child } = fixture(); const initial = head(root, child.id).ordinary; cards.editCard(child.id, { title: 'after' });
    unlinkSync(cardHistoryFile(root, child.id, initial.entry_id));
    expect(cards.read(child.id)!.title).toBe('after'); expect(() => cards.readCardVersion(child.id, 1)).toThrow();
    const path = cardHistoryFile(root, child.id, head(root, child.id).ordinary.entry_id); const stored = JSON.parse(readFileSync(path, 'utf8'));
    stored.predecessor.version = stored.version; writeFileSync(path, JSON.stringify(stored)); expect(() => cards.read(child.id)).toThrow();
  });

  it.each(['message', 'head'] as const)('publication uncertainty at %s stops without receipt/hint or subsequent publication', stage => {
    const { root, cards, child } = fixture(); const before = readFileSync(cardHeadFile(root, child.id)); const message = notice();
    const renames: string[] = []; const freshness = { cardProjectionChanged: jest.fn(), runtimeChanged: jest.fn(), agentMembershipChanged: jest.fn() };
    const failing = new CardService(root, freshness, { ...io, rename: (from, to) => {
      renames.push(String(to)); if (String(to) === (stage === 'message' ? cardMailboxFile(root, child.id, message.id) : cardHeadFile(root, child.id))) throw new Error('rename failed'); renameSync(from, to);
    } });
    expect(() => failing.enqueueNotification(child.id, message)).toThrow(PublicationOutcomeUnknownError);
    expect(renames).toEqual(stage === 'message' ? [cardMailboxFile(root, child.id, message.id)] : [cardMailboxFile(root, child.id, message.id), cardHeadFile(root, child.id)]);
    expect(freshness.cardProjectionChanged).not.toHaveBeenCalled(); expect(freshness.runtimeChanged).not.toHaveBeenCalled();
    expect(readFileSync(cardHeadFile(root, child.id))).toEqual(before); expect(cards.readPendingNotifications(child.id)).toEqual([]);
  });

  it.each([
    { operation: 'open', offset: 1, unknown: false }, { operation: 'write', offset: 2, unknown: false },
    { operation: 'fsync', offset: 3, unknown: false }, { operation: 'close', offset: 4, unknown: false },
    { operation: 'rename', offset: 5, unknown: true }, { operation: 'open', offset: 6, unknown: true },
    { operation: 'fsync', offset: 7, unknown: true }, { operation: 'close', offset: 8, unknown: true },
  ])('stops at immutable/head publication $operation stage $offset without follow-up', ({ operation, offset, unknown }) => {
    for (const mutation of ['ordinary', 'enqueue'] as const) for (const publication of [0, 1]) {
      const { root, child } = fixture(); let count = 0; const operations: string[] = []; const failure = new Error('injected publication failure');
      const hit = (name: string) => { operations.push(name); count++; if (count === publication * 8 + (publication === 1 ? 3 : 0) + offset) { expect(name).toBe(operation); throw failure; } };
      const failingIo: ReplacementFileIo = {
        open: ((...args: Parameters<typeof openSync>) => { hit('open'); return openSync(...args); }) as typeof openSync,
        write: ((...args: Parameters<typeof writeSync>) => { hit('write'); return Reflect.apply(writeSync, undefined, args); }) as typeof writeSync,
        fsync: fd => { hit('fsync'); fsyncSync(fd); }, close: fd => { hit('close'); closeSync(fd); },
        rename: (from, to) => { hit('rename'); renameSync(from, to); },
      };
      const freshness = { cardProjectionChanged: jest.fn(), runtimeChanged: jest.fn(), agentMembershipChanged: jest.fn() };
      const cards = new CardService(root, freshness, failingIo);
      let caught: unknown; try { if (mutation === 'ordinary') cards.editCard(child.id, { title: 'after' }); else cards.enqueueNotification(child.id, notice()); } catch (error) { caught = error; }
      if (unknown) expect(caught).toBeInstanceOf(PublicationOutcomeUnknownError); else expect(caught).toBe(failure);
      expect(operations).toHaveLength(publication * 8 + (publication === 1 ? 3 : 0) + offset);
      for (const effect of Object.values(freshness)) expect(effect).not.toHaveBeenCalled();
    }
  });
});
