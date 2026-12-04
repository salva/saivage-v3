import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CardService, initProjectTree, testAnalystMutationServices, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { publishInitialChildCard, readLinkedChildren } from '../../src/persistence/card-files.js';
import { cardHeadFile } from '../../src/persistence/layout.js';
import { installRetainedChildOrder } from '../helpers/retained-child-order.js';

const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

function project(): { root: string; cards: CardService } {
  const root = mkdtempSync(join(tmpdir(), 'card-relationship-reads-'));
  roots.push(root);
  initProjectTree(root);
  return { root, cards: new CardService(root) };
}

function input(parent: string, type: 'goal' | 'code' = 'code') {
  return { type, parent, title: `${parent} child`, bootstrap_content: 'brief', created_by: 'analyst' as const, bootstrap_author: { kind: 'agent' as const, agent: 'analyst' } };
}

function corruptCurrent(root: string, id: string): void {
  writeFileSync(cardHeadFile(root, id), '{bad json}');
}

describe('CardService scoped relationship reads', () => {
  it('filters a retained interspersed tombstone in one exact hierarchy read and appends a new link', () => {
    const { root, cards } = project();
    const parent = cards.create(input('project', 'goal'));
    const a = cards.create(input(parent.id));
    const b = cards.create(input(parent.id));
    const c = cards.create(input(parent.id));
    cards.create(input('project'));
    const { artifact } = installRetainedChildOrder(root, cards.read(parent.id)!, [c.id, a.id, b.id]);
    const reopened = new CardService(root);
    expect(reopened.listChildren(parent.id)).toEqual([c.id, a.id, b.id]);

    const analyst = testAnalystMutationServices(root, reopened, (_id, note) => ({ ok: true, notificationId: note.id })).cards;
    expect(analyst.delete([a.id])).toEqual({
      kind: 'returned', success: true, data: { deleted: [a.id], top_level_deleted: [a.id] },
    });
    const paths: string[] = [];
    expect(readLinkedChildren(root, parent.id, { onRead: path => paths.push(path) }).map(({ id }) => id))
      .toEqual([c.id, b.id]);
    expect(paths.filter(path => path.endsWith('/card-head.json')).sort()).toEqual(
      ['project', parent.id, a.id, b.id, c.id].map(id => cardHeadFile(root, id)).sort(),
    );
    expect(reopened.readCardVersion(a.id, a.version_seq + 1)).toMatchObject({ kind: 'found', value: { kind: 'card-tombstone' } });
    expect(reopened.readCardVersion(parent.id, artifact.version)).toMatchObject({
      kind: 'found', value: { change: { kind: 'reorder' }, card: { active_child_order: [c.id, a.id, b.id] } },
    });
    const d = reopened.create(input(parent.id));
    expect(reopened.listChildren(parent.id)).toEqual([c.id, b.id, d.id]);
    expect(reopened.read(parent.id)).toMatchObject({
      child_membership: [a.id, b.id, c.id, d.id], active_child_order: [c.id, a.id, b.id, d.id],
    });
  });

  it('distinguishes a live childless parent from unlinked and tombstoned parents', () => {
    const { root, cards } = project();
    const unlinked = publishInitialChildCard(root, input('project'), TEST_WORKFLOWS.cardTypes.get('code')!);
    const leaf = cards.create(input('project', 'goal'));
    expect(cards.listChildren(leaf.id)).toEqual([]);
    cards.deleteSubtrees([leaf.id], () => true, 'analyst');
    for (const id of [unlinked.id, leaf.id]) {
      expect(() => cards.listChildren(id)).toThrow(new Error(`Parent card '${id}' does not exist.`));
    }
  });

  it('preserves relationship semantics and committed preorder', () => {
    const { root, cards } = project();
    const goal = cards.create(input('project', 'goal'));
    const first = cards.create(input(goal.id, 'goal'));
    const nested = cards.create(input(first.id));
    const second = cards.create(input(goal.id, 'goal'));
    const secondNested = cards.create(input(second.id));

    expect(cards.getParent('project')).toBeNull();
    expect(cards.getParent(nested.id)).toBe(first.id);
    expect(cards.getAncestors(nested.id)).toEqual(['project', goal.id, first.id]);
    expect(cards.list().map((card) => card.id)).toEqual(['project', goal.id, first.id, second.id, nested.id, secondNested.id]);
    installRetainedChildOrder(root, cards.read(goal.id)!, [second.id, first.id]);
    expect(cards.readCurrentSubtree(goal.id).map((card) => card.id)).toEqual([goal.id, second.id, secondNested.id, first.id, nested.id]);
    expect(cards.list().map((card) => card.id)).toEqual(['project', goal.id, second.id, first.id, secondNested.id, nested.id]);
  });

  it('returns independent nested lists and sees subsequent supported updates freshly', () => {
    const { cards } = project();
    const first = cards.create(input('project'));
    const second = cards.create(input('project'));
    const held = cards.list();
    const edited = cards.list();
    edited[0]!.child_membership.length = 0;
    edited[0]!.active_child_order.reverse();
    edited[2]!.lifecycle.status = 'running';
    expect(held[0]!.child_membership).toEqual([first.id, second.id]);
    expect(held[0]!.active_child_order).toEqual([first.id, second.id]);
    expect(held[2]!.lifecycle.status).toBe('backlog');
    expect(cards.list()).toEqual(held);
    cards.setStatus(second.id, 'running');
    expect(cards.list()[2]!.lifecycle.status).toBe('running');
    expect(held[2]!.lifecycle.status).toBe('backlog');
  });

  it('returns independent nested observations and sees subsequent supported updates freshly', () => {
    const { cards } = project();
    const goal = cards.create(input('project', 'goal'));
    const child = cards.create(input(goal.id));
    const held = cards.readCurrentSubtree(goal.id);
    const edited = cards.readCurrentSubtree(goal.id);
    edited[0]!.child_membership.length = 0;
    edited[0]!.active_child_order.reverse();
    edited[1]!.lifecycle.status = 'running';
    expect(cards.readCurrentSubtree(goal.id)).toEqual(held);
    cards.setStatus(child.id, 'running');
    expect(cards.readCurrentSubtree(goal.id)[1]!.lifecycle.status).toBe('running');
    expect(held[1]!.lifecycle.status).toBe('backlog');
  });

  it('ignores unlinked targets and stops at tombstones without consuming their descendants', () => {
    const { root, cards } = project();
    const unlinked = publishInitialChildCard(root, input('project'), TEST_WORKFLOWS.cardTypes.get('code')!);
    expect(cards.readCurrentSubtree(unlinked.id)).toEqual([]);
    const goal = cards.create(input('project', 'goal'));
    const child = cards.create(input(goal.id));
    cards.deleteSubtrees([goal.id], () => true, 'analyst');
    corruptCurrent(root, child.id);
    expect(cards.readCurrentSubtree(goal.id)).toEqual([]);
    expect(cards.readCurrentSubtree('project').map((card) => card.id)).toEqual(['project']);
    expect(cards.list().map((card) => card.id)).toEqual(['project']);
  });

  it('rejects a missing linked canonical selection rather than treating it as absence', () => {
    const { root, cards } = project();
    const goal = cards.create(input('project', 'goal'));
    const child = cards.create(input(goal.id));
    unlinkSync(cardHeadFile(root, child.id));
    expect(() => cards.readCurrentSubtree(goal.id)).toThrow();
    expect(() => cards.list()).toThrow();
  });

  it('visits each reached descendant membership fold once',()=>{
    const {root,cards}=project();const parent=cards.create(input('project','goal'));const first=cards.create(input(parent.id,'goal'));const nested=cards.create(input(first.id));const second=cards.create(input(parent.id));const paths:string[]=[];
    const tree=cards.readCardInspectionTree(parent.id,1,{onRead:(path)=>paths.push(path)});expect(tree).toMatchObject({kind:'found',value:[{card:{id:parent.id},activeDescendantCount:3},{card:{id:first.id},activeDescendantCount:1},{card:{id:second.id},activeDescendantCount:0}]});for(const id of ['project',parent.id,first.id,nested.id,second.id])expect(paths.filter((path)=>path===cardHeadFile(root,id))).toHaveLength(1);
  });

  it('returns operation-specific absence for well-formed inactive targets and rejects every malformed ID', () => {
    const { cards } = project();
    expect(cards.getParent('card-z')).toBeNull();
    expect(cards.getAncestors('card-z')).toEqual([]);
    expect(cards.readCurrentSubtree('card-z')).toEqual([]);
    for (const call of [
      () => cards.getParent('bad'), () => cards.getAncestors('bad'), () => cards.readCurrentSubtree('bad'),
    ]) expect(call).toThrow();
  });

  it('fails on reached malformed state but ignores an unrelated malformed linked branch', () => {
    const { root, cards } = project();
    const healthy = cards.create(input('project', 'goal'));
    const reached = cards.create(input(healthy.id));
    const unrelated = cards.create(input('project'));
    corruptCurrent(root, unrelated.id);

    expect(cards.getParent(reached.id)).toBe(healthy.id);
    expect(cards.getAncestors(reached.id)).toEqual(['project', healthy.id]);
    expect(cards.readCurrentSubtree(healthy.id).map((card) => card.id)).toEqual([healthy.id, reached.id]);
    expect(() => cards.list()).toThrow();
    corruptCurrent(root, reached.id);
    expect(() => cards.getParent(reached.id)).toThrow();
    expect(() => cards.readCurrentSubtree(healthy.id)).toThrow();
  });

});
