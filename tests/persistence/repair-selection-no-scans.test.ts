import { afterEach, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { inspectCardSelection, readCardRepairParent, restoreCardSelection, UnsupportedCardArtifactFormatError } from '../../src/persistence/card-files.js';
import { inspectRepairTarget } from '../../src/persistence/repair-target.js';
import { inspectAuthoredRecordSelection, restoreAuthoredRecordSelection } from '../../src/persistence/authored-record-files.js';
import { appendConversationBatch, inspectConversationIndex, inspectConversationSegment } from '../../src/persistence/conversation-file.js';
import {
  cardAcceptedRecordFile,
  cardHeadFile,
  cardHistoryFile,
  cardMailboxFile,
  cardPreviousHeadFile,
  cardRecordHeadFile,
  cardRecordPreviousHeadFile,
  cardConversationVersionIndexFile,
  conversationPreviousIndexFile,
} from '../../src/persistence/layout.js';
import { TEXT_ROW_POLICY } from '../helpers/row-policy-fixtures.js';

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks(); syncBuiltinESMExports();
  while (roots.length) fs.rmSync(roots.pop()!, {recursive:true, force:true});
});

function guardInspection(failRead?: string) {
  const originalOpen = fs.openSync;
  const paths: string[] = [];
  const scan = jest.spyOn(fs, 'readdirSync').mockImplementation(() => {
    throw new Error('unexpected scan');
  });
  const directory = jest.spyOn(fs, 'opendirSync').mockImplementation(() => {
    throw new Error('unexpected directory open');
  });
  jest.spyOn(fs, 'openSync').mockImplementation((path, flags, ...rest) => {
    if (flags !== 'r' && flags !== fs.constants.O_RDONLY) throw new Error('inspection write descriptor');
    paths.push(String(path));
    if (path === failRead) throw new Error('unexpected body read failure');
    return originalOpen(path, flags, ...rest);
  });
  syncBuiltinESMExports();
  return {
    paths,
    noScans() {
      expect(scan).not.toHaveBeenCalled();
      expect(directory).not.toHaveBeenCalled();
    },
  };
}

it.each([
  'card', 'record', 'nonmember', 'mailbox', 'malformed-mailbox', 'discard-usable', 'discard-both-disagree',
  'discard-read-current', 'discard-read-previous', 'restore-read-current',
] as const)('limits inspection to the exact selected documents (%s)', (scenario) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'repair-attribution-'));
  roots.push(root);
  initProjectTree(root);
  const cards = new CardService(root);
  const { id } = cards.create({
    type: 'code', parent: 'project', title: 'first', bootstrap_content: 'brief', created_by: 'analyst',
  });
  const current = cardHeadFile(root, id);
  const previous = cardPreviousHeadFile(root, id);
  const read = (path: string) => JSON.parse(fs.readFileSync(path, 'utf8'));
  const replace = (path: string, value: unknown) => {
    fs.unlinkSync(path);
    fs.writeFileSync(path, JSON.stringify(value));
  };
  const cardTarget = { kind: 'card', cardId: id } as const;
  if (scenario === 'nonmember') {
    const index = cardConversationVersionIndexFile(root, id, 'planner');
    const guard = guardInspection();
    expect(() => inspectRepairTarget(root, TEST_WORKFLOWS, {
      kind: 'conversation', sessionId: `agent:planner:${id}`,
    })).toThrow('Conversation is not a configured card session.');
    expect(guard.paths).toContain(current);
    expect(guard.paths).not.toContain(index);
    expect(guard.paths).not.toContain(conversationPreviousIndexFile(index));
    guard.noScans();
    return;
  }
  if (scenario === 'record') {
    const definition = { filename: 'status.md' };
    cards.acceptRecord(id, definition.filename, 'first', { kind: 'agent', agent: 'analyst' });
    cards.acceptRecord(id, definition.filename, 'second', { kind: 'agent', agent: 'analyst' });
    const path = cardRecordHeadFile(root, id, definition);
    const sibling = cardRecordHeadFile(root, id, { filename: 'brief.md' });
    const { accepted } = read(sibling);
    replace(path, { ...read(path), accepted });
    const body = cardAcceptedRecordFile(root, id, accepted.entry_id);
    const guard = guardInspection();
    expect(() => inspectRepairTarget(root, TEST_WORKFLOWS, {
      kind: 'record', cardId: id, name: definition.filename,
    })).toThrow('exact identity mismatch');
    expect(guard.paths.slice(guard.paths.indexOf(path))).toEqual([path, body]);
    expect(guard.paths).not.toContain(sibling);
    expect(guard.paths).not.toContain(cardRecordPreviousHeadFile(root, id, definition));
    guard.noScans();
    return;
  }
  if (scenario === 'mailbox' || scenario === 'malformed-mailbox') {
    const notification = {
      id: '11111111-1111-4111-8111-111111111111',
      content: 'pending',
      created_at: new Date().toISOString(),
    };
    cards.enqueueNotification(id, notification);
    const body = cardMailboxFile(root, id, notification.id);
    const message = read(body);
    message.notification.id = '22222222-2222-4222-8222-222222222222';
    fs.writeFileSync(body, scenario === 'mailbox' ? JSON.stringify(message) : 'bad message');
    const guard = guardInspection();
    const inspect = () => inspectRepairTarget(root, TEST_WORKFLOWS, cardTarget);
    if (scenario === 'mailbox') {
      expect(inspect).toThrow('mailbox reference and document identity disagree');
      expect(guard.paths.at(-1)).toBe(body);
      expect(guard.paths).not.toContain(previous);
    } else {
      expect(inspect().steps.map((step) => step.description)).toEqual([
        expect.stringContaining('Fresh-publish previous card'),
        expect.stringContaining(`Move exact corrupt canonical path ${relative(root, body)} to `),
      ]);
      expect(guard.paths).toContain(previous);
    }
    guard.noScans();
    return;
  }
  cards.editCard(id, { title: 'second' });
  const head = read(current);
  const prior = read(previous);
  const latestId = head.ordinary.entry_id;
  head.ordinary.entry_id = prior.ordinary.entry_id;
  const body = cardHistoryFile(root, id, head.ordinary.entry_id);
  if (scenario === 'discard-read-previous') replace(current, {});
  else replace(current, head);
  if (scenario === 'discard-both-disagree') {
    prior.ordinary.entry_id = latestId;
    replace(previous, prior);
  }
  const guard = guardInspection(scenario.includes('read-') ? body : undefined);
  const inspect = () => inspectRepairTarget(
    root, TEST_WORKFLOWS, cardTarget,
    scenario.startsWith('discard') ? { discardCard: true, cardType: 'code' } : {},
  );
  if (scenario === 'discard-both-disagree') {
    expect(inspect().steps.at(-1)?.description).toContain('Publish synthetic runtime:repair');
    expect(guard.paths.slice(guard.paths.indexOf(current))).toEqual([
      current, body, previous, cardHistoryFile(root, id, latestId),
    ]);
    guard.noScans();
    return;
  }
  expect(inspect).toThrow(
    scenario === 'card' ? 'history reference and document identity disagree'
      : scenario === 'discard-usable' ? 'Usable previous card selection refuses discard'
      : 'unexpected body read failure',
  );
  expect(guard.paths.at(-1)).toBe(body);
  expect(guard.paths.includes(previous)).toBe(
    scenario === 'discard-usable' || scenario === 'discard-read-previous',
  );
  guard.noScans();
});

it.each(['discard-no-previous', 'discard-unsupported-previous', 'restore-usable-previous', 'restore-unsupported-previous', 'discard-healthy-current'] as const)(
  'distinguishes unsupported and healthy card selections without extra reads or writes (%s)', (scenario) => {
    const root = fs.mkdtempSync(join(tmpdir(), 'repair-card-unsupported-')); roots.push(root); initProjectTree(root);
    const cards = new CardService(root);
    const card = cards.create({ type: 'code', parent: 'project', title: 'first', bootstrap_content: 'brief', created_by: 'analyst' });
    const current = cardHeadFile(root, card.id);
    const previous = cardPreviousHeadFile(root, card.id);
    if (scenario !== 'discard-no-previous') cards.editCard(card.id, { title: 'second' });
    const artifactPath = (selector: string) => cardHistoryFile(root, card.id, JSON.parse(fs.readFileSync(selector, 'utf8')).ordinary.entry_id);
    const previousUnsupported = scenario.endsWith('unsupported-previous') || scenario === 'discard-healthy-current';
    const inspectPrevious = scenario.endsWith('unsupported-previous');
    const currentArtifact = artifactPath(current);
    const selected = previousUnsupported ? artifactPath(previous) : currentArtifact;
    const unsupported = JSON.stringify({ ...JSON.parse(fs.readFileSync(selected, 'utf8')), format_version: 7 });
    fs.writeFileSync(selected, unsupported);
    if (inspectPrevious) fs.writeFileSync(currentArtifact, 'malformed current');
    const { paths, noScans } = guardInspection();
    expect(() => inspectRepairTarget(root, TEST_WORKFLOWS, { kind: 'card', cardId: card.id }, {
      discardCard: scenario.startsWith('discard'),
    })).toThrow(scenario === 'discard-healthy-current' ? /Healthy current card selection refuses discard/ : UnsupportedCardArtifactFormatError);
    expect(paths.at(-1)).toBe(scenario === 'discard-healthy-current' ? currentArtifact : selected);
    expect(paths.includes(previous)).toBe(inspectPrevious);
    noScans();
    expect(fs.readFileSync(selected, 'utf8')).toBe(unsupported);
    expect(fs.existsSync(join(root, '.saivage', 'repair-attic'))).toBe(false);
  },
);

it.each([13, 14, 15, 16])('repair primitives refuse old format %s and use only exact supplied selectors without scans or inspection write descriptors', version => {
  const root = fs.mkdtempSync(join(tmpdir(), 'repair-no-scans-')); roots.push(root); initProjectTree(root);
  const cards = new CardService(root);
  const card = cards.create({type:'code', parent:'project', title:'first', bootstrap_content:'brief', created_by:'analyst'});
  cards.editCard(card.id, {title:'second'});
  cards.acceptRecord(card.id, 'status.md', 'accepted', { kind: 'agent', agent: 'analyst' }); cards.openRecord(card.id, 'status.md');
  const definition = {filename:'status.md', format:'markdown' as const, schema:'work-status.v1', bootstrap:false, declared:true};
  appendConversationBatch({projectRoot:root}, [{id:'text', session_id:'agent:planner:project', role:'assistant', kind:'text', content:'hello', timestamp:'2026-10-04T00:00:00.000Z', context_policy:TEXT_ROW_POLICY, round_id:`r-assistant-${'0'.repeat(32)}`, message_index:1, block_index:0}]);
  const cardBytes = fs.readFileSync(cardPreviousHeadFile(root, card.id));
  const recordBytes = fs.readFileSync(cardRecordPreviousHeadFile(root, card.id, definition));
  const indexPath = cardConversationVersionIndexFile(root, 'project', 'planner');
  const indexBytes = fs.readFileSync(indexPath);
  const previous = conversationPreviousIndexFile(indexPath);
  const previousIndex = JSON.parse(fs.readFileSync(previous, 'utf8'));
  expect(previousIndex.format_version).toBe(17);
  fs.unlinkSync(previous);
  const oldIndexBytes = Buffer.from(JSON.stringify({ ...previousIndex, format_version: version }));
  fs.writeFileSync(previous, oldIndexBytes);
  const scan = jest.spyOn(fs, 'readdirSync').mockImplementation(() => { throw new Error('directory scan'); });
  const openDirectory = jest.spyOn(fs, 'opendirSync').mockImplementation(() => { throw new Error('directory scan'); });
  const originalOpen = fs.openSync;
  const open = jest.spyOn(fs, 'openSync').mockImplementation((path, flags, ...rest) => {
    if (flags !== 'r' && flags !== fs.constants.O_RDONLY) throw new Error('inspection write descriptor');
    return originalOpen(path, flags, ...rest);
  });
  syncBuiltinESMExports();
  expect(readCardRepairParent(root, card.id)?.id).toBe('project');
  const selectedCard = inspectCardSelection(root, card.id, cardBytes);
  const selectedRecord = inspectAuthoredRecordSelection(root, card.id, definition, recordBytes);
  const index = inspectConversationIndex(root, 'agent:planner:project', indexBytes);
  expect(inspectConversationSegment(root, 'agent:planner:project', index)?.projection.rows).toHaveLength(1);
  expect(() => inspectConversationIndex(root, 'agent:planner:project', fs.readFileSync(previous))).toThrow();
  expect(fs.readFileSync(previous)).toEqual(oldIndexBytes);
  expect(open).toHaveBeenCalled(); open.mockRestore(); syncBuiltinESMExports();
  restoreCardSelection(root, card.id, selectedCard.selection, 'replacement');
  restoreAuthoredRecordSelection(root, card.id, definition, selectedRecord.head, 'replacement');
  expect(scan).not.toHaveBeenCalled(); expect(openDirectory).not.toHaveBeenCalled();
  expect(JSON.parse(fs.readFileSync(cardHeadFile(root, card.id), 'utf8')).head_id).not.toBe(selectedCard.selection.head_id);
});
