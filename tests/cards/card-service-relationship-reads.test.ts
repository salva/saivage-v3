import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { publishInitialChildCard } from '../../src/persistence/card-files.js';
import { cardHeadFile } from '../../src/persistence/layout.js';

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
  it('treats filtered active-order identity as a byte-stable no-op and counts only active displacement', () => {
    const { root, cards } = project();
    const first = cards.create(input('project'));
    const second = cards.create(input('project'));
    const tombstoned = cards.create(input('project'));
    expect(cards.reorderChildren('project', [first.id, tombstoned.id, second.id])).toEqual({ ok: true, changed: 2 });
    cards.deleteSubtrees([tombstoned.id], () => true, 'analyst');
    const path = cardHeadFile(root, 'project');
    const before = readFileSync(path);
    const version = cards.read('project')!.version_seq;

    expect(cards.reorderChildren('project', [first.id, second.id])).toEqual({ ok: true, changed: 0 });
    expect(readFileSync(path)).toEqual(before);
    expect(cards.read('project')!.version_seq).toBe(version);

    expect(cards.reorderChildren('project', [second.id, first.id])).toEqual({ ok: true, changed: 2 });
    expect(cards.read('project')).toMatchObject({
      child_membership: [first.id, second.id, tombstoned.id],
      active_child_order: [second.id, first.id, tombstoned.id],
    });
  });

  it('counts only active ordinals with three active children and multiple retained tombstones', () => {
    const { root, cards } = project();
    const [first, firstTombstone, second, secondTombstone, third] = Array.from({ length: 5 }, () => cards.create(input('project')));
    cards.deleteSubtrees([firstTombstone.id, secondTombstone.id], () => true, 'analyst');
    const path = cardHeadFile(root, 'project');
    const beforeIdentity = readFileSync(path);

    expect(cards.reorderChildren('project', [first.id, second.id, third.id])).toEqual({ ok: true, changed: 0 });
    expect(readFileSync(path)).toEqual(beforeIdentity);
    expect(cards.reorderChildren('project', [third.id, first.id, second.id])).toEqual({ ok: true, changed: 3 });
    expect(cards.read('project')).toMatchObject({
      child_membership: [first.id, firstTombstone.id, second.id, secondTombstone.id, third.id],
      active_child_order: [third.id, first.id, second.id, firstTombstone.id, secondTombstone.id],
    });
  });

  it.each([
    { requested: ['card-a'], missing: ['card-b'], extra: [] },
    { requested: ['card-a', 'card-a'], missing: ['card-b'], extra: [] },
    { requested: ['card-a', 'card-z'], missing: ['card-b'], extra: ['card-z'] },
  ])('returns the exact mismatch shape without changed for $requested', ({ requested, missing, extra }) => {
    const { cards } = project();
    const first = cards.create(input('project'));
    const second = cards.create(input('project'));
    const aliases = new Map([['card-a', first.id], ['card-b', second.id]]);
    const expanded = requested.map((id) => aliases.get(id) ?? id);

    expect(cards.reorderChildren('project', expanded)).toEqual({
      ok: false,
      reason: 'ordered child ids do not match current children',
      missing: missing.map((id) => aliases.get(id) ?? id),
      extra: extra.map((id) => aliases.get(id) ?? id),
    });
  });

  it('preserves relationship semantics and committed preorder', () => {
    const { cards } = project();
    const goal = cards.create(input('project', 'goal'));
    const first = cards.create(input(goal.id, 'goal'));
    const nested = cards.create(input(first.id));
    const second = cards.create(input(goal.id, 'goal'));
    const secondNested = cards.create(input(second.id));

    expect(cards.getParent('project')).toBeNull();
    expect(cards.getParent(nested.id)).toBe(first.id);
    expect(cards.getAncestors(nested.id)).toEqual(['project', goal.id, first.id]);
    expect(cards.list().map((card) => card.id)).toEqual(['project', goal.id, first.id, second.id, nested.id, secondNested.id]);
    cards.reorderChildren(goal.id, [second.id, first.id]);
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
