import { afterEach, expect, it, jest } from '@jest/globals';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { inspectCardSelection, readCardRepairParent, restoreCardSelection, UnsupportedCardArtifactFormatError } from '../../src/persistence/card-files.js';
import { inspectRepairTarget } from '../../src/persistence/repair-target.js';
import { inspectAuthoredRecordSelection, restoreAuthoredRecordSelection } from '../../src/persistence/authored-record-files.js';
import { appendConversationBatch, inspectConversationIndex, inspectConversationSegment } from '../../src/persistence/conversation-file.js';
import { cardHeadFile, cardHistoryFile, cardPreviousHeadFile, cardRecordPreviousHeadFile, cardConversationVersionIndexFile, conversationPreviousIndexFile } from '../../src/persistence/layout.js';
import { TEXT_ROW_POLICY } from '../helpers/row-policy-fixtures.js';

const roots: string[] = [];
afterEach(() => {
  jest.restoreAllMocks(); syncBuiltinESMExports();
  while (roots.length) fs.rmSync(roots.pop()!, {recursive:true, force:true});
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
    const originalOpen = fs.openSync;
    const paths: string[] = [];
    jest.spyOn(fs, 'readdirSync').mockImplementation(() => { throw new Error('unexpected scan'); });
    jest.spyOn(fs, 'openSync').mockImplementation((path, flags, ...rest) => {
      if (flags !== 'r' && flags !== fs.constants.O_RDONLY) throw new Error('inspection write descriptor');
      paths.push(String(path));
      return originalOpen(path, flags, ...rest);
    });
    syncBuiltinESMExports();
    expect(() => inspectRepairTarget(root, TEST_WORKFLOWS, { kind: 'card', cardId: card.id }, {
      discardCard: scenario.startsWith('discard'),
    })).toThrow(scenario === 'discard-healthy-current' ? /Healthy current card selection refuses discard/ : UnsupportedCardArtifactFormatError);
    expect(paths.at(-1)).toBe(scenario === 'discard-healthy-current' ? currentArtifact : selected);
    expect(paths.includes(previous)).toBe(inspectPrevious);
    expect(fs.readFileSync(selected, 'utf8')).toBe(unsupported);
    expect(fs.existsSync(join(root, '.saivage', 'repair-attic'))).toBe(false);
  },
);

it.each([13, 14])('repair primitives refuse old format %s and use only exact supplied selectors without scans or inspection write descriptors', version => {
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
  expect(previousIndex.format_version).toBe(15);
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
