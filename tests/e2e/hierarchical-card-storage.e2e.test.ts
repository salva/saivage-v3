import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { CardService, testAnalystMutationServices } from '../helpers/canonical-project.js';
import { installRetainedChildOrder } from '../helpers/retained-child-order.js';
import { appendConversationBatch, readConversation } from '../../src/persistence/conversation-file.js';
import { cardRecordHeadFile, cardHeadFile } from '../../src/persistence/layout.js';
import { readCommittedCardArtifactCatalog } from '../../src/persistence/card-files.js';
import { testRecordDefinition } from '../helpers/record-definitions.js';
import { parseConversationSessionId, type ConversationSessionId } from '../../src/schemas/index.js';
import { CanonicalCardFilesReadModel, type CanonicalCardFilesReader } from '../../src/application/read-models/canonical-card-files-read-model.js';
import { toCardView } from '../../src/application/read-models/card-view.js';
import { compileProjectWorkflows } from '../../src/runtime/runtime-api.js';
import { appOrigin, closeServer, initializeProject, listen, productionTestConfig, startProductionApp, writeProductionConfig } from '../helpers/production-composition-e2e.js';

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function input(parent: string, type: 'goal' | 'code' = 'code') { return { type, parent, title: type, bootstrap_content: `${type} brief`, created_by: 'analyst' as const }; }
function row(session_id: ConversationSessionId, id: string) { return { id, session_id, role: 'user' as const, kind: 'text' as const, content: id, context_policy: { kind: 'content', storage: 'durable', replacement: { kind: 'retain' }, audience: 'primary_and_summarizer', evidence: { kind: 'none' }, compactable: true } as const, round_id: 'r-user-00000000000000000000000000000000', message_index: 0, block_index: 0, timestamp: '2026-07-17T00:00:00.000Z' }; }

describe('reset-only hierarchical card storage', () => {
  it('survives restart with exact heads, records, conversations, retained order, and safe deletion', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-hierarchy-e2e-')); roots.push(root);
    let providerCalls = 0;
    const provider = createServer((_req, res) => { providerCalls++; res.writeHead(500).end(); });
    const port = await listen(provider);
    try {
      const config = productionTestConfig(port);
      writeProductionConfig(root, config);
      initializeProject(root);
      const workflows = compileProjectWorkflows(config, { projectRoot: root });
      const readStore = () => new CardService(root, undefined, undefined, workflows);
      const cards = readStore();
      const goal = cards.create(input('project', 'goal'));
      const retainedTombstone = cards.create(input(goal.id));
      const firstChild = cards.create(input(goal.id));
      const secondChild = cards.create(input(goal.id));
      const survivor = cards.create(input('project'));
      const removed = cards.create(input('project', 'goal'));
      const branch = cards.create(input(removed.id, 'goal'));
      const leaf = cards.create(input(branch.id));
      const otherLeaf = cards.create(input(removed.id));
      installRetainedChildOrder(root, cards.read(removed.id)!, [otherLeaf.id, branch.id]);
      expect(cards.listChildren(removed.id)).toEqual([otherLeaf.id, branch.id]);
      const survivorBefore = readFileSync(cardHeadFile(root, survivor.id));
      expect(readFileSync(cardHeadFile(root, goal.id), 'utf8')).toContain('"kind":"card-head"');
      expect(readFileSync(cardRecordHeadFile(root, firstChild.id, testRecordDefinition('brief.md')), 'utf8')).toContain('"kind":"record-head"');
      cards.openRecord(firstChild.id, 'status.md'); cards.editRecord(firstChild.id, 'status.md', 'status'); cards.closeRecord(firstChild.id, 'status.md', 'executor');
      const statusHead = cardRecordHeadFile(root, firstChild.id, testRecordDefinition('status.md'));
      const statusHeadBefore = readFileSync(statusHead);
      const firstChildSession = parseConversationSessionId(`agent:executor:${firstChild.id}`);
      appendConversationBatch({ projectRoot: root }, [row(firstChildSession, 'message')]);
      const firstChildStreamBefore = readFileSync(cardHeadFile(root, firstChild.id), 'utf8');
      const secondChildStreamBefore = readFileSync(cardHeadFile(root, secondChild.id), 'utf8');
      const goalVersionBefore = cards.read(goal.id)!.version_seq;
      installRetainedChildOrder(root, cards.read(goal.id)!, [secondChild.id, retainedTombstone.id, firstChild.id]);
      expect(cards.listChildren(goal.id)).toEqual([secondChild.id, retainedTombstone.id, firstChild.id]);
      const analyst = testAnalystMutationServices(root, cards, (_id, note) => ({ ok: true, notificationId: note.id })).cards;
      expect(analyst.delete([retainedTombstone.id])).toMatchObject({
        kind: 'returned', success: true, data: { deleted: [retainedTombstone.id] },
      });
      expect(readFileSync(cardHeadFile(root, firstChild.id), 'utf8')).toBe(firstChildStreamBefore);
      expect(readFileSync(cardHeadFile(root, secondChild.id), 'utf8')).toBe(secondChildStreamBefore);
      const reordered = readStore();
      expect(reordered.read(goal.id)).toMatchObject({
        version_seq: goalVersionBefore + 1,
        child_membership: [retainedTombstone.id, firstChild.id, secondChild.id],
        active_child_order: [secondChild.id, retainedTombstone.id, firstChild.id],
      });
      expect(reordered.read(firstChild.id)?.version_seq).toBe(firstChild.version_seq);
      expect(reordered.read(secondChild.id)?.version_seq).toBe(secondChild.version_seq);
      expect(reordered.listChildren(goal.id)).toEqual([secondChild.id, firstChild.id]);
      expect(toCardView(reordered, reordered.read(secondChild.id)!).logical_path).toBe('1.1');
      expect(toCardView(reordered, reordered.read(firstChild.id)!).logical_path).toBe('1.2');
      const files = new CanonicalCardFilesReadModel(() => reordered satisfies CanonicalCardFilesReader);
      const childrenPath = `.saivage/cards/project/children/${goal.id.split('-').at(-1)!}/children`;
      const filesResult = files.list(childrenPath);
      if ('statusCode' in filesResult) throw new Error('Expected Files child directory.');
      expect(filesResult.body.files.map(({ name }) => name)).toEqual([secondChild.id.split('-').at(-1), firstChild.id.split('-').at(-1)]);
      const catalog = readCommittedCardArtifactCatalog(root, goal.id);
      if (catalog.kind !== 'found') throw new Error('Expected goal history.');
      const parentRows = catalog.value.rows.filter((row) => row.kind === 'card-version');
      expect(parentRows.every((artifact) => artifact.format_version === 8)).toBe(true);
      const linkRows = parentRows.filter((artifact) => artifact.change?.kind === 'child_link');
      expect(linkRows.map((artifact) => artifact.card.child_membership)).toEqual([
        [retainedTombstone.id], [retainedTombstone.id, firstChild.id], [retainedTombstone.id, firstChild.id, secondChild.id],
      ]);
      expect(linkRows.every((artifact) => artifact.change?.changed_fields.join(',') === 'child_membership,active_child_order')).toBe(true);
      const reorderRows = parentRows.filter((artifact) => artifact.change?.kind === 'reorder');
      expect(reorderRows.map((artifact) => artifact.card.child_membership)).toEqual([
        [retainedTombstone.id, firstChild.id, secondChild.id],
      ]);
      expect(reorderRows.map((artifact) => artifact.card.active_child_order)).toEqual([
        [secondChild.id, retainedTombstone.id, firstChild.id],
      ]);
      expect(reorderRows.every((artifact) => artifact.change?.changed_fields.join(',') === 'active_child_order')).toBe(true);
      const appended = cards.create(input(goal.id));
      expect(cards.listChildren(goal.id)).toEqual([secondChild.id, firstChild.id, appended.id]);
      const deleted = cards.deleteSubtrees([removed.id, firstChild.id, branch.id]);
      expect(deleted).toEqual({ kind: 'deleted', requested: [removed.id, firstChild.id, branch.id], deleted: [firstChild.id, leaf.id, branch.id, otherLeaf.id, removed.id] });
      mkdirSync(join(root, '.saivage', 'cards', 'project', 'children', 'z'));

      const restarted = readStore();
      expect(restarted.read(goal.id)).not.toBeNull();
      expect(restarted.read(firstChild.id)).toBeNull();
      expect(readFileSync(statusHead)).toEqual(statusHeadBefore);
      expect(restarted.readRecordVersion(firstChild.id, 'status.md', 1)).toEqual({ kind: 'card-not-found' });
      expect(restarted.read(survivor.id)?.lifecycle.status).toBe('backlog');
      expect(readFileSync(cardHeadFile(root, survivor.id))).toEqual(survivorBefore);
      expect(restarted.read(leaf.id)).toBeNull();
      expect(restarted.listChildren(goal.id)).toEqual([secondChild.id, appended.id]);
      const childHistory = readCommittedCardArtifactCatalog(root, firstChild.id);
      if (childHistory.kind !== 'found') throw new Error('Expected reached child history');
      const tombstone = childHistory.value.rows.find((row) => row.kind === 'card-tombstone');
      expect(tombstone).toMatchObject({ format_version: 8, version: firstChild.version_seq + 1 });
      if (!tombstone) throw new Error('Expected tombstone');
      const token = 'hierarchy-test-operator';
      const app = await startProductionApp(root, token);
      try {
        for (const to of [tombstone.version, 'current']) {
          const response = await fetch(`${appOrigin(app)}/api/cards/${firstChild.id}/diff?from=${firstChild.version_seq}&to=${to}`, {
            headers: { authorization: `Bearer ${token}` },
          });
          expect(response.status).toBe(200);
          const body = await response.json();
          expect(body).toMatchObject({
            card_id: firstChild.id, from: firstChild.version_seq,
            to: { kind: 'version', version: tombstone.version },
            diff: expect.arrayContaining([{ field: 'deleted', before: false, after: true }]),
          });
          expect(JSON.stringify(body)).not.toContain('pending_notifications');
        }
      } finally { await app.stop(); }
      const historical=restarted.readRecordVersion(goal.id,'brief.md',1);expect(historical.kind).toBe('found');if(historical.kind==='found')expect(historical.value.projection.versionUrl).toContain('&v=1');
      expect(restarted.read('card-z')).toBeNull();
      expect(restarted.list().map(({ id }) => id)).not.toContain('card-z');
      expect(readConversation(root, firstChildSession).physicalRows.map(({ id }) => id)).toEqual(['message']);
      appendConversationBatch({ projectRoot: root }, [row(firstChildSession, 'after-tombstone')]);
      expect(readConversation(root, firstChildSession).physicalRows.map(({ id }) => id)).toEqual(['message', 'after-tombstone']);
      expect(restarted.getParent(restarted.create(input(goal.id)).id)).toBe(goal.id);
      expect(providerCalls).toBe(0);
    } finally { await closeServer(provider); }
  });
});
