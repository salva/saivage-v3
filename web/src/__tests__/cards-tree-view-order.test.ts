import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import CardsTreeView from '../components/cards/CardsTreeView.vue';
import type { CardTreeNode, ChildrenLoadState } from '../stores/cards';
import { hierarchyView } from './card-view-fixtures';

const state = (status: ChildrenLoadState['status'], error: string | null = null): ChildrenLoadState => ({ status, error, refreshing: false, stale: false, staleReason: null, refreshError: null });
const loaded = (): ChildrenLoadState => state('loaded-nonempty');
const node = (id: string, path: string | null, children: readonly CardTreeNode[] = []): CardTreeNode => ({ card: hierarchyView(id, { title: id }), logicalPath: path, childNodes: children });

describe('CardsTreeView hierarchy slices', () => {
  it('renders immutable slice order and locally derived paths', () => {
    const tree = [node('project', null, [node('card-b', '1'), node('card-a', '2')])];
    const wrapper = mount(CardsTreeView, { props: { tree, expandedIds: new Set(['project']), forcedExpandedIds: new Set<string>(), selectedCardId: null, loadStateFor: loaded } });
    expect(wrapper.findAll('.node-title').map((entry) => entry.text())).toEqual(['project', 'card-b', 'card-a']);
    expect(wrapper.findAll('.node-path').map((entry) => entry.text())).toEqual(['1', '2']);
  });

  it('keeps three sibling native targets with distinct events and a shared row diagnostic', async () => {
    const states: Record<string, ChildrenLoadState> = { project: loaded(), 'card-a': state('error', 'branch failed') };
    const parent = { ...node('card-a', '1'), card: hierarchyView('card-a', { title: 'Card A title', type: 'goal', permitted_child_types: ['code'] }) };
    const tree = [node('project', null, [parent])];
    const wrapper = mount(CardsTreeView, { props: { tree, expandedIds: new Set(['project']), forcedExpandedIds: new Set<string>(), selectedCardId: null, loadStateFor: (id) => states[id] ?? state('undiscovered') } });
    const row = wrapper.findAll('.tree-node')[1]!;
    const controls = row.findAll(':scope > button');
    expect(controls.map((control) => control.attributes('type'))).toEqual(['button', 'button', 'button']);
    expect(controls.map((control) => control.attributes('aria-label'))).toEqual([
      'Show children of Card A title if retry succeeds', 'Card A title, Path 1, Goal', 'Retry children of Card A title',
    ]);
    expect(controls[1]!.attributes('title')).toBe('Card A title, Path 1, Goal');
    expect(controls[0]!.attributes('aria-expanded')).toBe('false');
    const diagnostic = wrapper.get('.node-error');
    expect(diagnostic.text()).toBe('branch failed');
    expect(controls.map((control) => control.attributes('aria-describedby'))).toEqual(Array(3).fill(diagnostic.attributes('id')));
    expect(row.attributes('role')).toBeUndefined();
    expect(row.attributes('tabindex')).toBeUndefined();
    const actions = () => ['toggle', 'retry', 'select'].map((name) => wrapper.emitted(name));
    await row.trigger('click');
    await row.trigger('keydown', { key: 'Enter' });
    expect(actions()).toEqual([undefined, undefined, undefined]);
    await controls[0]!.trigger('click');
    expect(actions()).toEqual([[['card-a']], undefined, undefined]);
    await controls[2]!.trigger('click');
    expect(actions()).toEqual([[['card-a']], [['card-a']], undefined]);
    await controls[1]!.trigger('click');
    expect(actions()).toEqual([[['card-a']], [['card-a']], [['card-a']]]);
  });

  it('offers discovery only for configured non-leaves that are not confirmed empty', () => {
    const states: Record<string, ChildrenLoadState> = {
      project: loaded(), 'card-a': state('undiscovered'), 'card-b': state('undiscovered'), 'card-c': state('confirmed-leaf'),
      'card-d': state('loading'),
      'card-e': { ...state('confirmed-leaf'), stale: true, staleReason: 'refresh-failed', refreshError: 'Empty branch refresh failed' },
    };
    const tree = [node('project', null, [
      { ...node('card-a', '1'), card: hierarchyView('card-a', { title: 'card-a', type: 'goal', permitted_child_types: ['code'] }) },
      node('card-b', '2'),
      { ...node('card-c', '3'), card: hierarchyView('card-c', { title: 'card-c', type: 'goal', permitted_child_types: ['code'] }) },
      { ...node('card-d', '4'), card: hierarchyView('card-d', { title: 'card-d', type: 'goal', permitted_child_types: ['code'] }) },
      { ...node('card-e', '5'), card: hierarchyView('card-e', { title: 'card-e', type: 'goal', permitted_child_types: ['code'] }) },
    ])];
    const wrapper = mount(CardsTreeView, { props: { tree, expandedIds: new Set(['project']), forcedExpandedIds: new Set<string>(), selectedCardId: null, loadStateFor: (id) => states[id] ?? loaded() } });
    const rows = wrapper.findAll('.tree-node');
    expect(rows[1]!.get('button.node-toggle').attributes('aria-label')).toBe('Discover children of card-a');
    expect(rows[2]!.find('button.node-toggle').exists()).toBe(false);
    expect(rows[3]!.find('button.node-toggle').exists()).toBe(false);
    expect(rows[4]!.get('button.node-toggle').attributes()).toMatchObject({
      'aria-label': 'Loading children of card-d', 'aria-expanded': 'false', disabled: '',
    });
    expect(rows[5]!.find('button.node-toggle').exists()).toBe(false);
    expect(rows[5]!.get('button.node-retry').attributes('aria-label')).toBe('Retry children of card-e');
    expect(wrapper.get('.node-error').text()).toContain('Empty branch refresh failed');
  });

  it('selects only a represented exact row and route-forces represented ancestors', () => {
    const child = { ...node('card-a', '1', [node('card-a-b', '1.1')]), card: hierarchyView('card-a', { title: 'card-a', type: 'goal', permitted_child_types: ['code'] }) };
    const tree = [node('project', null, [child])];
    const wrapper = mount(CardsTreeView, { props: { tree, expandedIds: new Set(['project', 'card-a']), forcedExpandedIds: new Set(['project', 'card-a']), selectedCardId: 'card-a-b', loadStateFor: loaded } });
    expect(wrapper.findAll('.tree-node.selected')).toHaveLength(1);
    expect(wrapper.find('.tree-node.selected').attributes('aria-current')).toBeUndefined();
    expect(wrapper.findAll('[aria-current="true"]')).toHaveLength(1);
    expect(wrapper.get('.tree-node.selected > button.node-select[aria-current="true"]').text()).toContain('card-a-b');
    for (const toggle of wrapper.findAll('button.node-toggle')) {
      expect(toggle.attributes()).toMatchObject({
        'aria-label': expect.stringContaining('Expanded to show selected card'), 'aria-expanded': 'true', disabled: '',
      });
    }
  });
});
