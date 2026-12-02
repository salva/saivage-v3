import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { closeSync, existsSync, fsyncSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WebSocket } from 'ws';

import { CardService } from '../helpers/canonical-project.js';
import type { LiveSyncInvalidateFrame } from '../../src/contracts/index.js';
import type { ReplacementFileIo } from '../../src/persistence/replace-file.js';
import { LiveSyncSocket } from '../../src/server/live-sync-socket.js';
import { SyncHub } from '../../src/server/sync-hub.js';
import { initProjectTree } from '../helpers/canonical-project.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/publication-outcome.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { cardHeadFile, cardHistoryRoot } from '../../src/persistence/layout.js';

const context = { actor: 'analyst' as const, surface: 'runtime' as const, reason: 'sync effects' };

function input(parent = 'project') {
  return { type: 'code' as const, parent, title: 'card', bootstrap_content: 'brief', created_by: 'analyst' as const, bootstrap_author: { kind: 'agent' as const, agent: 'analyst' } };
}

function versionFrames(cardId: string, parentId: string | null): LiveSyncInvalidateFrame[] {
  return [
    { t: 'invalidate', resource: 'cards', scope: 'detail', card_id: cardId },
    { t: 'invalidate', resource: 'cards', scope: 'history', card_id: cardId },
    { t: 'invalidate', resource: 'cards', scope: 'diff', card_id: cardId },
    { t: 'invalidate', resource: 'cards', scope: 'children', card_id: cardId },
    ...(parentId ? [{ t: 'invalidate', resource: 'cards', scope: 'children', card_id: parentId } as const] : []),
  ];
}

function block(cards: CardService, id: string): void {
  cards.setStatus(id, 'running');
  cards.commitActivationOutcome(id, { status: 'blocked', summary: 'blocked', result: workflowResult('BLOCKED', 'blocked') }, '2026-08-15T00:00:00.000Z');
}

describe('CardService scoped mutation-to-frame effects', () => {
  let root: string;
  let ws: WebSocket;
  let hub: SyncHub;
  let cards: CardService;

  const frames = (): LiveSyncInvalidateFrame[] => jest.mocked(ws.send).mock.calls.map(([payload]) => JSON.parse(payload as string) as LiveSyncInvalidateFrame);
  const flush = (): LiveSyncInvalidateFrame[] => { jest.advanceTimersByTime(10); return frames(); };
  const clear = (): void => { jest.mocked(ws.send).mockClear(); };

  beforeEach(() => {
    jest.useFakeTimers();
    root = mkdtempSync(join(tmpdir(), 'saivage-card-sync-effects-'));
    initProjectTree(root);
    ws = { OPEN: 1, CONNECTING: 0, readyState: 1, send: jest.fn(), close: jest.fn(), removeAllListeners: jest.fn() } as unknown as WebSocket;
    const live = new LiveSyncSocket();
    live.add(ws);
    hub = new SyncHub(live, 10);
    cards = new CardService(root, hub);
  });

  afterEach(() => {
    hub.dispose();
    jest.useRealTimers();
    rmSync(root, { recursive: true, force: true });
  });

  it('publishes only the linked parent version scopes for create', () => {
    const child = cards.create(input());

    expect(flush()).toEqual([...versionFrames('project', null), { t: 'invalidate', resource: 'runtime' }]);
    expect(frames().some((frame) => frame.resource === 'cards' && frame.card_id === child.id)).toBe(false);
  });

  it('reads only the parent initially and freshly admits it after complete child publication before linking', () => {
    cards.create(input());
    const events: string[] = [];
    const io: ReplacementFileIo = {
      open: openSync, write: writeSync, fsync: fsyncSync, close: closeSync,
      rename(from, to) { if (to === cardHeadFile(root, 'project')) events.push('parent-link'); renameSync(from, to); },
    };
    const service = new CardService(root, undefined, io); const originalRead = service.read.bind(service);
    jest.spyOn(service, 'read').mockImplementation(id => {
      events.push(`read:${id}`);
      if (id === 'project' && events.filter(event => event === 'read:project').length === 2) {
        expect(existsSync(cardHeadFile(root, 'card-b'))).toBe(true);
        expect(service.readRecordCurrent('card-b', 'brief.md')).toMatchObject({ kind: 'card-not-found' });
      }
      return originalRead(id);
    });
    service.create(input());
    expect(events).toEqual(['read:project', 'read:project', 'parent-link']);
  });

  it('rejects post-publication parent admission before any link publication', () => {
    const service = new CardService(root); const originalRead = service.read.bind(service); let reads = 0;
    jest.spyOn(service, 'read').mockImplementation(id => {
      const card = originalRead(id);
      if (id === 'project' && ++reads === 2) return card ? { ...card, lifecycle: { status: 'done' as const, result: workflowResult('DONE', 'done'), error: null, completed_at: '2026-10-03T00:00:00.000Z' } } : null;
      return card;
    });
    expect(() => service.create(input())).toThrow(/Cannot link a child under/);
    expect(existsSync(cardHeadFile(root, 'card-a'))).toBe(true);
    expect(cards.read('project')!.child_membership).toEqual([]);
    expect(flush()).toEqual([]);
  });

  it('publishes exact parent-owned reorder scopes and containing-parent row scope', () => {
    const parent = cards.create({ ...input(), type: 'goal' });
    const first = cards.create(input(parent.id));
    const second = cards.create(input(parent.id));
    flush(); clear();

    cards.reorderChildren(parent.id, [second.id, first.id]);

    expect(flush()).toEqual(versionFrames(parent.id, 'project'));
  });

  it('orders link and real-reorder effects strictly after their successful head publication', () => {
    const events: string[] = [];
    const freshness = {
      cardProjectionChanged(effect: { scope: string }) { events.push(`effect:${effect.scope}`); },
      runtimeChanged() { events.push('effect:runtime'); },
      agentMembershipChanged() { events.push('effect:membership'); },
    };
    const io = {
      open(path: string, flags: number) { if (path.includes('.card-head.json.')) events.push('publication:open'); return openSync(path, flags); },
      write: writeSync, fsync: fsyncSync, close: closeSync, rename: renameSync,
    } as unknown as ReplacementFileIo;
    const service = new CardService(root, freshness, io);

    const first = service.create(input());
    expect(events[0]).toBe('publication:open');
    expect(events.slice(1)).toEqual(['effect:detail', 'effect:history', 'effect:diff', 'effect:children', 'effect:runtime', 'effect:membership']);

    events.length = 0;
    const second = service.create(input());
    events.length = 0;
    service.reorderChildren('project', [second.id, first.id]);
    expect(events[0]).toBe('publication:open');
    expect(events.slice(1)).toEqual(['effect:detail', 'effect:history', 'effect:diff', 'effect:children']);
  });

  it('publishes exact detail, history, diff, own-children, and containing-parent scopes for a child patch', () => {
    const child = cards.create(input());
    flush(); clear();

    cards.editCard(child.id, { title: 'changed' });

    expect(flush()).toEqual(versionFrames(child.id, 'project'));
  });

  it('publishes no record target for open, edit, or discard and one exact target only for close', () => {
    const child = cards.create(input());
    flush(); clear();

    const draft = cards.openRecord(child.id, 'status.md');
    const working = cards.editRecord(child.id, 'status.md', 'working');
    cards.discardRecord(child.id, 'status.md');
    expect(flush()).toEqual([]);

    const next = cards.openRecord(child.id, 'status.md');
    const edited = cards.editRecord(child.id, 'status.md', 'closed');
    cards.closeRecord(child.id, 'status.md', 'executor');
    expect(flush()).toEqual([{ t: 'invalidate', resource: 'cards', scope: 'record', card_id: child.id, record_name: 'status.md' }]);
  });

  it('publishes every tombstoned card scope, all record slots, and one coalesced containing-parent scope', () => {
    const parent = cards.create({ ...input(), type: 'goal' });
    const child = cards.create(input(parent.id));
    flush(); clear();

    cards.deleteSubtrees([parent.id], () => true);

    expect(flush()).toEqual([
      ...versionFrames(child.id, parent.id),
      { t: 'invalidate', resource: 'cards', scope: 'record', card_id: child.id, record_name: 'brief.md' },
      { t: 'invalidate', resource: 'cards', scope: 'record', card_id: child.id, record_name: 'status.md' },
      { t: 'invalidate', resource: 'runtime' },
      ...versionFrames(parent.id, 'project').filter((frame) => !(frame.resource === 'cards' && frame.scope === 'children' && frame.card_id === parent.id)),
      { t: 'invalidate', resource: 'cards', scope: 'record', card_id: parent.id, record_name: 'brief.md' },
      { t: 'invalidate', resource: 'cards', scope: 'record', card_id: parent.id, record_name: 'status.md' },
      { t: 'invalidate', resource: 'cards', scope: 'record', card_id: parent.id, record_name: 'review.md' },
    ]);
  });

  it('preflights the whole deletion union and emits no hints or later writes after simulated uncertainty', () => {
    const goal = cards.create({ ...input(), type: 'goal' });
    const leaf = cards.create(input(goal.id));
    const other = cards.create(input());
    const survivor = cards.create(input());
    const survivorHead = readFileSync(cardHeadFile(root, survivor.id));
    const targets = [other.id, leaf.id, goal.id, leaf.id];
    flush(); clear();
    const renames: string[] = [];
    const io: ReplacementFileIo = {
      open: openSync, write: writeSync, fsync: fsyncSync, close: closeSync,
      rename(from, to) {
        renames.push(String(to));
        if (to === cardHeadFile(root, goal.id)) throw new Error('test-only uncertain replacement');
        renameSync(from, to);
      },
    };
    const service = new CardService(root, hub, io);
    expect(() => service.deleteSubtrees(targets, (card) => card.id !== other.id)).toThrow(/Deletion denied/);
    expect(renames).toEqual([]);
    expect(flush()).toEqual([]);
    cards.setStatus(other.id, 'running'); flush(); clear();
    expect(() => service.deleteSubtrees(targets, () => true)).toThrow(/Deletion denied/);
    expect(renames).toEqual([]);
    expect(flush()).toEqual([]);
    cards.stopRunning(other.id); flush(); clear();

    expect(() => service.deleteSubtrees(targets, () => true)).toThrow(PublicationOutcomeUnknownError);
    expect(renames).toEqual([
      expect.stringMatching(new RegExp(`^${cardHistoryRoot(root, leaf.id)}/`)), cardHeadFile(root, leaf.id),
      expect.stringMatching(new RegExp(`^${cardHistoryRoot(root, goal.id)}/`)), cardHeadFile(root, goal.id),
    ]);
    expect(flush().filter((frame) => frame.resource === 'cards' && frame.scope === 'history'))
      .toEqual([{ t: 'invalidate', resource: 'cards', scope: 'history', card_id: leaf.id }]);
    // The test injected a known no-effect rename failure. Consume that fixture prefix independently.
    const fresh = new CardService(root);
    expect(fresh.list().map(({ id }) => id)).toEqual(['project', goal.id, other.id, survivor.id]);
    expect(fresh.readCardVersion(leaf.id, leaf.version_seq + 1)).toMatchObject({ kind: 'found', value: { kind: 'card-tombstone' } });
    expect(readFileSync(cardHeadFile(root, survivor.id))).toEqual(survivorHead);
  });

  it('emits no hint for no-op and outcome-unknown head publication failure', () => {
    const child = cards.create(input());
    const sibling = cards.create(input());
    flush(); clear();
    cards.editCard(child.id, {});
    expect(cards.reorderChildren('project', [child.id, sibling.id])).toEqual({ ok: true, changed: 0 });
    expect(flush()).toEqual([]);

    const failure = new Error('injected append failure');
    const failingIo: ReplacementFileIo = {
      open: openSync,
      write: writeSync,
      fsync: fsyncSync,
      rename(from, to) { renameSync(from, to); if (String(to).endsWith('card-head.json')) throw failure; },
      close: closeSync,
    };
    const failingCards = new CardService(root, hub, failingIo);
    expect(() => failingCards.reorderChildren('project', [sibling.id, child.id])).toThrow(PublicationOutcomeUnknownError);
    expect(flush()).toEqual([]);
  });

  it('emits no link or membership effects when the parent head publication is outcome-unknown', () => {
    const failure = new Error('injected link append failure');
    const failingIo: ReplacementFileIo = {
      open: openSync,
      write: writeSync,
      fsync: fsyncSync,
      rename(from, to) { renameSync(from, to); if (String(to).endsWith('/project/card-head.json')) throw failure; },
      close: closeSync,
    };
    const failingCards = new CardService(root, hub, failingIo);

    expect(() => failingCards.create(input())).toThrow(PublicationOutcomeUnknownError);
    expect(flush()).toEqual([]);
  });

  it('prunes before effects and orders nested status admission/publication before metadata publication', () => {
    const child = cards.create(input());
    block(cards, child.id);
    flush(); clear();

    const events: string[] = [];
    const freshness = {
      cardProjectionChanged(effect: { scope: string }) { events.push(`effect:${effect.scope}`); },
      runtimeChanged() { events.push('effect:runtime'); },
      agentMembershipChanged() { events.push('effect:membership'); },
    };
    const io = {
      open(path: string, flags: number) { if (path.includes('.card-head.json.')) events.push('publication:open'); return openSync(path, flags); },
      write: writeSync, fsync: fsyncSync, close: closeSync, rename: renameSync,
    } as unknown as ReplacementFileIo;
    const service = new CardService(root, freshness, io);
    const originalRead = service.read.bind(service);
    jest.spyOn(service, 'read').mockImplementation((id) => { events.push('business:read'); return originalRead(id); });
    const originalSetStatus = service.setStatus.bind(service);
    const setStatus = jest.spyOn(service, 'setStatus').mockImplementation((id, status) => { events.push('business:setStatus'); return originalSetStatus(id, status); });

    expect(service.editCard(child.id, { title: child.title }, 'planner')).toMatchObject({ lifecycle: { status: 'blocked' } });
    expect(events).toEqual(['business:read']);
    expect(setStatus).not.toHaveBeenCalled();

    events.length = 0;
    expect(service.editCard(child.id, { title: 'corrected' }, 'planner')).toMatchObject({ title: 'corrected', lifecycle: { status: 'changed' } });
    expect(setStatus).toHaveBeenCalledWith(child.id, 'changed');
    expect(events.slice(0, 4)).toEqual(['business:read', 'business:setStatus', 'business:read', 'publication:open']);
    const publicationIndexes = events.flatMap((event, index) => event === 'publication:open' ? [index] : []);
    expect(publicationIndexes).toHaveLength(2);
    expect(events.slice(publicationIndexes[0]! + 1, publicationIndexes[1]!)).toEqual([
      'effect:detail', 'effect:history', 'effect:diff', 'effect:children', 'effect:children', 'effect:runtime', 'business:read',
    ]);
    expect(events.slice(publicationIndexes[1]! + 1)).toEqual([
      'effect:detail', 'effect:history', 'effect:diff', 'effect:children', 'effect:children',
    ]);
  });

  it('lets the exact second-publication failure escape with only completed status-prefix effects', () => {
    const child = cards.create(input());
    block(cards, child.id);
    flush(); clear();

    const failure = new Error('injected metadata publication failure');
    const events: string[] = [];
    let publications = 0;
    const freshness = {
      cardProjectionChanged(effect: { scope: string }) { events.push(`effect:${effect.scope}`); },
      runtimeChanged() { events.push('effect:runtime'); },
      agentMembershipChanged() { events.push('effect:membership'); },
    };
    const io = {
      open(path: string, flags: number) { if (path.includes('.card-head.json.')) { publications += 1; events.push(`publication:${publications}:open`); } return openSync(path, flags); },
      write: writeSync,
      rename(from: string, to: string) { renameSync(from, to); if (to.endsWith('card-head.json')) { events.push(`publication:${publications}:write`); if (publications === 2) throw failure; } },
      fsync: fsyncSync,
      close: closeSync,
    } as unknown as ReplacementFileIo;
    const service = new CardService(root, freshness, io);
    const originalRead = service.read.bind(service);
    jest.spyOn(service, 'read').mockImplementation((id) => { events.push('business:read'); return originalRead(id); });
    const originalSetStatus = service.setStatus.bind(service);
    jest.spyOn(service, 'setStatus').mockImplementation((id, status) => { events.push('business:setStatus'); return originalSetStatus(id, status); });

    let caught: unknown;
    try { service.editCard(child.id, { title: 'uncertain metadata' }, 'planner'); }
    catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(PublicationOutcomeUnknownError);
    expect(events).toEqual([
      'business:read', 'business:setStatus', 'business:read',
      'publication:1:open', 'publication:1:write',
      'effect:detail', 'effect:history', 'effect:diff', 'effect:children', 'effect:children', 'effect:runtime', 'business:read',
      'publication:2:open', 'publication:2:write',
    ]);
  });

  it('retains a notification enqueued by status publication effects before a blocked-card edit', () => {
    const child = cards.create(input());
    block(cards, child.id);
    let once = true;
    const service = new CardService(root, {
      cardProjectionChanged() {
        if (!once) return;
        once = false;
        cards.enqueueNotification(child.id, { id: '11111111-1111-4111-8111-111111111111', content: 'new note', created_at: '2026-09-09T00:00:00.000Z' });
      },
      runtimeChanged() {}, agentMembershipChanged() {},
    });
    const before = cards.read(child.id)!.version_seq;
    const edited = service.editCard(child.id, { title: 'revised' }, 'planner');
    expect(edited.version_seq).toBe(before + 3);
    expect(edited.pending_notifications).toEqual(['11111111-1111-4111-8111-111111111111']);
    expect(cards.read(child.id)).toMatchObject({ version_seq: before + 3, pending_notifications: ['11111111-1111-4111-8111-111111111111'] });
  });

  it('fresh-folds enqueue across activation, reorder and selected-ID removal', () => {
    const first = cards.create(input());
    const second = cards.create(input());
    const initial = cards.read('project')!.version_seq;
    cards.enqueueNotification('project', { id: '11111111-1111-4111-8111-111111111111', content: 'first', created_at: '2026-09-09T00:00:00.000Z' });
    cards.setStatus('project', 'running');
    cards.reorderChildren('project', [second.id, first.id]);
    cards.enqueueNotification('project', { id: '22222222-2222-4222-8222-222222222222', content: 'second', created_at: '2026-09-09T00:00:01.000Z' });
    cards.removeNotifications('project', ['11111111-1111-4111-8111-111111111111']);
    const current = cards.read('project')!;
    expect(current.version_seq).toBe(initial + 5);
    expect(current.pending_notifications).toEqual(['22222222-2222-4222-8222-222222222222']);
    expect(current.active_child_order).toEqual([second.id, first.id]);
    expect(current.lifecycle.status).toBe('running');
  });

  it('emits no record hint when close reports an outcome-unknown record head publication failure', () => {
    const child = cards.create(input());
    const draft = cards.openRecord(child.id, 'status.md');
    const edited = cards.editRecord(child.id, 'status.md', 'review');
    flush(); clear();

    const failure = new Error('injected record close failure');
    const failingIo: ReplacementFileIo = {
      open: openSync,
      write: writeSync,
      fsync: fsyncSync,
      rename(from, to) { renameSync(from, to); if (String(to).endsWith('/record-status.json')) throw failure; },
      close: closeSync,
    };
    const failingCards = new CardService(root, hub, failingIo);

    expect(() => failingCards.closeRecord(child.id, 'status.md', 'executor')).toThrow(PublicationOutcomeUnknownError);
    expect(flush()).toEqual([]);
  });

  it('fails fast without effects when immutable card or record version creation fails', () => {
    const child = cards.create(input());
    const draft = cards.openRecord(child.id, 'status.md');
    flush(); clear();
    const missingIo: ReplacementFileIo = {
      open() { throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
      write: writeSync, fsync: fsyncSync, close: closeSync, rename: renameSync,
    };
    const missingCards = new CardService(root, hub, missingIo);
    expect(() => missingCards.editCard(child.id, { title: 'not published' })).toThrow('missing');
    expect(flush()).toEqual([]);
    expect(() => missingCards.editRecord(child.id, 'status.md', 'not published')).toThrow(PublicationOutcomeUnknownError);
    expect(flush()).toEqual([]);
  });
});
