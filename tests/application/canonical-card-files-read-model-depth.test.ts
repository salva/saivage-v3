import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CanonicalCardFilesReadModel, type CanonicalCardFilesReader } from '../../src/application/read-models/canonical-card-files-read-model.js';
import { MAX_CARD_DEPTH } from '../../src/schemas/card-id.js';
import { cardHistoryFile } from '../../src/persistence/layout.js';
import { readCommittedCardArtifactCatalog } from '../../src/persistence/card-files.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import type { CardArtifact } from '../../src/persistence/canonical-card-artifacts.js';
import type { CardRecord } from '../../src/schemas/index.js';
import { installRetainedChildOrder } from '../helpers/retained-child-order.js';

function cardPath(depth: number): string {
  return `.saivage/cards/project${'/children/a'.repeat(depth)}`;
}

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('CanonicalCardFilesReadModel card depth', () => {
  it('delegates a depth-twelve path and rejects a thirteenth without a reader call', () => {
    const getCanonicalCardFilesMetadata = jest.fn((_cardId: string) => ({ kind: 'card-not-found' as const }));
    const reader = {
      getCanonicalCardFilesMetadata,
    } as unknown as CanonicalCardFilesReader;
    const model = new CanonicalCardFilesReadModel(() => reader);
    const twelve = `card-${Array.from({ length: MAX_CARD_DEPTH }, () => 'a').join('-')}`;

    expect(model.list(cardPath(MAX_CARD_DEPTH))).toEqual({ statusCode: 404, body: { error: 'Path not found', path: cardPath(MAX_CARD_DEPTH) } });
    expect(getCanonicalCardFilesMetadata).toHaveBeenCalledWith(twelve);
    getCanonicalCardFilesMetadata.mockClear();
    expect(model.list(cardPath(MAX_CARD_DEPTH + 1))).toEqual({ statusCode: 404, body: { error: 'Path not found', path: cardPath(MAX_CARD_DEPTH + 1) } });
    expect(getCanonicalCardFilesMetadata).not.toHaveBeenCalled();
  });
});

const NAMESPACE = '.saivage/cards/project';
const MAX_FILE_SIZE_BYTES = 1_048_576;

function fixture(): CardService {
  const root = mkdtempSync(join(tmpdir(), 'saivage-card-files-'));
  roots.push(root);
  initProjectTree(root);
  return new CardService(root);
}

function readerFor(cards: CardService): CanonicalCardFilesReader {
  return cards;
}

function lastRow(cards: CardService): CardArtifact {
  const result = readCommittedCardArtifactCatalog(cards.projectRoot, 'project');
  if (result.kind !== 'found') throw new Error('Expected project history.');
  return result.value.head;
}

function retitle(cards: CardService, title: string): CardRecord {
  return cards.editCard('project', { title }, 'planner');
}

describe('CanonicalCardFilesReadModel virtual card documents', () => {
  it('exposes only terminal card.json for a directly addressed retained tombstone',()=>{
    const cards=fixture();const child=cards.create({type:'code',parent:'project',title:'deleted',bootstrap_content:'brief',created_by:'analyst'});cards.deleteSubtrees([child.id],()=>true,'analyst');const model=new CanonicalCardFilesReadModel(()=>cards);const namespace=`${NAMESPACE}/children/a`;
    expect(model.list(namespace)).toMatchObject({body:{files:[{name:'card.json'}]}});const current=model.content(`${namespace}/card.json`);expect(current).toMatchObject({body:{version:2}});if('statusCode'in current)throw new Error('expected tombstone head');expect(JSON.parse(current.body.content)).toMatchObject({format_version:8,kind:'card-tombstone',card_id:child.id,change:{summary:'card deleted',changed_fields:['deleted'],actor:'analyst'}});expect(model.content(`${namespace}/card.json?v=1`)).toMatchObject({body:{version:1}});expect(model.list(`${namespace}/children`)).toMatchObject({statusCode:404});expect(model.content(`${namespace}/brief.md`)).toMatchObject({statusCode:404});
  });

  it('projects child-link, reorder, and deletion through the closed ordinary field vocabulary', () => {
    const cards=fixture();const first=cards.create({type:'code',parent:'project',title:'first',bootstrap_content:'brief',created_by:'analyst'});const second=cards.create({type:'code',parent:'project',title:'second',bootstrap_content:'brief',created_by:'analyst'});
    installRetainedChildOrder(cards.projectRoot, cards.read('project')!, [second.id, first.id]);
    const restarted = new CardService(cards.projectRoot);
    const model = new CanonicalCardFilesReadModel(() => restarted);
    const retained = model.content(`${NAMESPACE}/card.json?v=4`);
    if ('statusCode' in retained) throw new Error('Expected retained reorder document.');
    expect(JSON.parse(retained.body.content)).toMatchObject({
      card: { child_membership: [first.id, second.id], active_child_order: [second.id, first.id] },
      change: { summary: 'children reordered', changed_fields: ['active_child_order'], actor: null },
    });
    cards.deleteSubtrees([first.id],()=>true,'reviewer');const deleted=model.content(`${NAMESPACE}/children/a/card.json`);if('statusCode'in deleted)throw new Error('expected deletion document');expect(JSON.parse(deleted.body.content).change).toEqual({summary:'card deleted',changed_fields:['deleted'],actor:'reviewer'});
  });

  it('serves distinct current and immutable historical documents with both relationship arrays', () => {
    const cards = fixture();
    const child = cards.create({ type: 'code', parent: 'project', title: 'child', bootstrap_content: 'brief', created_by: 'analyst' });
    const model = new CanonicalCardFilesReadModel(() => readerFor(cards));

    const current = model.content(`${NAMESPACE}/card.json`);
    const historical = model.content(`${NAMESPACE}/card.json?v=1`);
    if ('statusCode' in current || 'statusCode' in historical) throw new Error('Expected card documents.');
    const currentDocument = JSON.parse(current.body.content) as { format_version: number; card: Record<string, unknown>; change: unknown };
    const historicalDocument = JSON.parse(historical.body.content) as { format_version: number; card: Record<string, unknown>; change: unknown };
    expect(currentDocument).toMatchObject({ kind: 'card-current', version_seq: 2, history_version: 2, card: { child_membership: [child.id], active_child_order: [child.id] } });
    expect(historicalDocument).toMatchObject({ format_version: 8, card: { child_membership: [], active_child_order: [] } });
    expect(currentDocument.card).not.toHaveProperty('children');
    expect(historicalDocument.card).not.toHaveProperty('children');
    expect(currentDocument.card).not.toHaveProperty('pending_notifications');
    expect(historicalDocument.card).not.toHaveProperty('pending_notifications');
    expect(currentDocument).not.toHaveProperty('entry_id');
    expect(historicalDocument.change).toBeNull();
    expect(current.body.size).toBe(Buffer.byteLength(current.body.content));
  });

  it('serves a small current document alongside an oversized retained snapshot with exact bytes and committed_at', () => {
    const cards = fixture();
    retitle(cards, `huge-${'x'.repeat(1_100_000)}`);
    const huge = lastRow(cards);
    retitle(cards, 'small again');
    const model = new CanonicalCardFilesReadModel(() => readerFor(cards));
    expect(readFileSync(cardHistoryFile(cards.projectRoot, 'project', huge.entry_id)).byteLength).toBeGreaterThan(MAX_FILE_SIZE_BYTES);

    const listed = model.list(NAMESPACE);
    const preview = model.content(`${NAMESPACE}/card.json`);
    if ('statusCode' in preview || 'statusCode' in listed) throw new Error('Expected success results.');
    const cardRow = listed.body.files.find(({ name }) => name === 'card.json')!;
    expect(cardRow.size).toBe(Buffer.byteLength(preview.body.content));
    expect(cardRow.size).toBe(preview.body.size);
    expect(cardRow.size).toBeLessThan(10_000);
    expect(cardRow.modifiedAt).toBe(preview.body.modifiedAt);
    expect(cardRow.modifiedAt).toBe(lastRow(cards).committed_at);
  });

  it('admits an oversized selected document alone against the virtual size', () => {
    const cards = fixture();
    retitle(cards, `oversized-${'y'.repeat(MAX_FILE_SIZE_BYTES + 4096)}`);
    const model = new CanonicalCardFilesReadModel(() => readerFor(cards));

    const preview = model.content(`${NAMESPACE}/card.json`);
    if (preview.statusCode !== 413) throw new Error('Expected a 413 admission.');
    expect(preview.body.maxSize).toBe(MAX_FILE_SIZE_BYTES);
    expect(preview.body.size).toBeGreaterThan(MAX_FILE_SIZE_BYTES);
    const listed = model.list(NAMESPACE);
    if ('statusCode' in listed) throw new Error('Expected a success listing.');
    expect(listed.body.files.find(({ name }) => name === 'card.json')!.size).toBe(preview.body.size);
  });

  it('keeps card.json?v=N size, modified time, and content stable after later publications', () => {
    const cards = fixture();
    retitle(cards, 'second title');
    const model = new CanonicalCardFilesReadModel(() => readerFor(cards));
    const before = model.content(`${NAMESPACE}/card.json?v=2`);
    if ('statusCode' in before) throw new Error('Expected a success result.');
    expect((JSON.parse(before.body.content) as { change: unknown }).change).toEqual({ summary: 'title updated', changed_fields: ['title'], actor: 'planner' });
    const secondRow = lastRow(cards);

    retitle(cards, 'third title');
    retitle(cards, 'fourth title');

    const after = model.content(`${NAMESPACE}/card.json?v=2`);
    if ('statusCode' in after) throw new Error('Expected a success result.');
    expect(after.body.content).toBe(before.body.content);
    expect(after.body.size).toBe(before.body.size);
    expect(after.body.modifiedAt).toBe(before.body.modifiedAt);
    expect(after.body.modifiedAt).toBe(secondRow.committed_at);
    expect(after.body.version).toBe(2);

    const current = model.content(`${NAMESPACE}/card.json`);
    if ('statusCode' in current) throw new Error('Expected a success result.');
    expect(current.body.version).toBe(4);
    expect(JSON.parse(current.body.content)).toMatchObject({ kind: 'card-current', version_seq: 4, history_version: 4, card: { title: 'fourth title' } });
    expect(current.body.content).not.toBe(after.body.content);
    expect(current.body.modifiedAt).toBe(lastRow(cards).committed_at);
  });

  it('does not expose physical storage layout in the namespace', () => {
    const cards = fixture();
    const model = new CanonicalCardFilesReadModel(() => readerFor(cards));
    const listed = model.list(NAMESPACE);
    if ('statusCode' in listed) throw new Error('Expected a success listing.');
    expect(listed.body.files.map(({ name }) => name)).not.toContain('card.jsonl');
    expect(model.content(`${NAMESPACE}/card.jsonl`).statusCode).toBe(404);
    expect(existsSync(join(cards.projectRoot, NAMESPACE, 'card.json'))).toBe(false);
  });
});
