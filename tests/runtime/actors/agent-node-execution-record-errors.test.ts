import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { cardHeadFile, cardPreviousHeadFile, cardRecordHeadFile, cardRecordPreviousHeadFile } from '../../../src/persistence/layout.js';
import { publishHeadFile } from '../../../src/persistence/publish-head.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CardService, initProjectTree, TEST_RUNTIME_WORKFLOWS } from '../../helpers/canonical-project.js';

import { NodeExecution as AgentNodeExecution } from '../../../src/runtime/actors/node-execution.js';
import { AgentExecutor, type ReviewerSnapshot } from '../../../src/runtime/actors/agent-executor.js';
import { PublicationOutcomeUnknownError } from '../../../src/contracts/publication-outcome.js';

type RecordMethods = {
  captureRecordHead(filename: string): unknown;
  discardWrittenRecords(node:unknown,names:Set<string>): void;
  closeAcceptedRecords(node:unknown,candidates:ReadonlyMap<string,unknown>,written:ReadonlySet<string>):unknown;
  validateRecords(node:unknown,baseline:ReadonlyMap<string,{revision:number;headId:string}|null>):unknown;
  prepareRecordRequirements(node:unknown):void;
};
const roots: string[] = [];
const gateCases: Array<['clean' | 'continue', 'exists' | 'updated']> = [
  ['clean','exists'], ['clean','updated'], ['continue','exists'], ['continue','updated'],
];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('AgentNodeExecution authored-record absence handling', () => {
  it('uses one inspection for pair capture and a separate fresh inspection for acceptance', () => {
    const root = mkdtempSync(join(tmpdir(), 'review-pair-projection-'));
    roots.push(root); initProjectTree(root);
    const store = new CardService(root);
    store.create({ type: 'code', parent: 'project', title: 'Displayed child', bootstrap_content: 'brief', created_by: 'analyst' });
    const inspection = jest.spyOn(store, 'readCardInspectionTree');
    const childListing = jest.spyOn(store, 'listChildren');
    const runner = new AgentExecutor({ cardId: 'project', store, workflows: TEST_RUNTIME_WORKFLOWS } as never, {} as never) as unknown as {
      captureReviewerPair(id: string, records: readonly string[], delivery: 'inventory'): { snapshot: unknown; message: { content: string } };
      reviewerStaleReason(id: string, before: unknown, records: readonly string[]): string | null;
    };
    try {
      const pair = runner.captureReviewerPair('project', ['status.md'], 'inventory');
      expect(pair.message.content).toContain('Displayed child');
      expect(inspection).toHaveBeenCalledTimes(1);
      expect(inspection).toHaveBeenLastCalledWith('project', 12);
      expect(childListing).not.toHaveBeenCalled();
      expect(runner.reviewerStaleReason('project', pair.snapshot, ['status.md'])).toBeNull();
      expect(inspection).toHaveBeenCalledTimes(2);
    } finally {
      inspection.mockRestore();
      childListing.mockRestore();
    }
  });

  it('keeps the same small message but fences the entire ordered live tree on demand', () => {
    const root = mkdtempSync(join(tmpdir(), 'review-demand-'));
    roots.push(root);
    initProjectTree(root);
    const store = new CardService(root);
    const runner = new AgentExecutor({ cardId: 'project', store, workflows: TEST_RUNTIME_WORKFLOWS } as never, {} as never) as unknown as {
      captureReviewerPair(id: string, records: readonly string[], delivery: 'on_demand'): {
        snapshot: ReviewerSnapshot;
        message: { role: string; content: string };
      };
      reviewerStaleReason(id: string, before: ReviewerSnapshot, records: readonly string[]): string | null;
    };
    const records = ['status.md', 'brief.md'];
    const capture = () => runner.captureReviewerPair('project', records, 'on_demand');
    const empty = capture();
    expect(empty.snapshot.cards.map(({ id }) => id)).toEqual(['project']);
    expect(empty.snapshot.includedRecordVersions).toEqual([]);
    expect(empty.message.role).toBe('user');
    expect(empty.message.content).toContain('accepted_version_url');
    expect(Buffer.byteLength(empty.message.content)).toBeLessThan(600);
    const create = (parent: string, title: string) => store.create({
      type: 'goal', parent, title, bootstrap_content: `assignment-${title}`, created_by: 'analyst',
    });
    const first = create('project', 'first');
    const removed = create('project', 'removed');
    const nested = create(first.id, 'nested');
    const last = create('project', 'last');
    store.deleteSubtrees([removed.id]);
    store.acceptRecord(nested.id, 'status.md', 'nested status', { kind: 'agent', agent: 'planner' });
    const tree = store.readCardInspectionTree('project', 12);
    if (tree.kind !== 'found') throw new Error('Missing fixture');
    expect(tree.value.map(({ card }) => card.id)).toEqual(['project', first.id, nested.id, last.id]);
    const rows = [...tree.value];
    const template = rows.at(-1)!;
    const original = store.readRecordCurrent.bind(store);
    const brief = original(last.id, 'brief.md');
    const absent = original(last.id, 'status.md');
    if (brief.kind !== 'found' || !brief.value.projection?.accepted) throw new Error('Missing brief');
    const expected = new Map<string, ReturnType<typeof original>>();
    for (let i = 0; i < 328; i++) {
      const id = `card-${String.fromCharCode(97 + Math.floor(i / 26), 97 + i % 26)}`;
      const title = `sentinel-${i}-${'x'.repeat(500)}`;
      rows.push({ ...template, card: { ...template.card, id, title }, headId: randomUUID(),
        ordinary: { ...template.ordinary, entry_id: randomUUID() } });
      const projection = brief.value.projection;
      expected.set(id, { ...brief, value: { ...brief.value, projection: {
        ...projection, headId: randomUUID(), accepted: { ...projection.accepted!, source_entry_id: randomUUID() },
      } } });
    }
    const inspection = jest.spyOn(store, 'readCardInspectionTree').mockReturnValue({ kind: 'found', value: rows });
    const reads = jest.spyOn(store, 'readRecordCurrent').mockImplementation((id, filename) => {
      const selected = expected.get(id);
      if (!selected) return original(id, filename);
      return filename === 'brief.md' ? selected : absent;
    });
    try {
      const pair = capture();
      expect(inspection).toHaveBeenCalledTimes(1);
      expect(inspection).toHaveBeenCalledWith('project', 12);
      expect(pair.message).toEqual(empty.message);
      expect(pair.snapshot.reviewedCardBootstrap).toEqual(empty.snapshot.reviewedCardBootstrap);
      expect(pair.snapshot.cards).toEqual(rows.map(({ card, headId, ordinary }) => ({
        id: card.id, versionSeq: card.version_seq, headId, ordinary,
      })));
      expect(pair.snapshot.includedRecordVersions).toEqual(rows.slice(1).flatMap(({ card }) =>
        records.map(filename => {
          const result = store.readRecordCurrent(card.id, filename);
          if (result.kind !== 'found') throw new Error('Missing fixture card');
          const record = result.value.projection;
          return { cardId: card.id, filename, headId: record?.headId ?? null, revision: record?.revision ?? null,
            sourceVersion: record?.accepted?.source_version ?? null, sourceEntryId: record?.accepted?.source_entry_id ?? null };
        })));
      expect(pair.snapshot.includedRecordVersions[0]!.sourceEntryId).toBeNull();
      expect(runner.reviewerStaleReason('project', pair.snapshot, records)).toBeNull();
      expect(inspection).toHaveBeenCalledTimes(2);
      rows[rows.length - 1] = { ...rows.at(-1)!, ordinary: { ...template.ordinary, entry_id: randomUUID() } };
      expect(runner.reviewerStaleReason('project', pair.snapshot, records)).toContain('changed');
      expect(capture().message).toEqual(empty.message);
      reads.mockImplementationOnce(() => { throw new Error('corrupt consumed record'); });
      expect(capture).toThrow('corrupt consumed record');
      reads.mockReturnValueOnce(absent);
      expect(capture).toThrow('no accepted bootstrap');
    } finally {
      inspection.mockRestore();
      reads.mockRestore();
    }
  });

  it.each(['card', 'record'] as const)('rejects a fresh %s selection identity even with identical revision and payload', (target) => {
    const root = mkdtempSync(join(tmpdir(), 'review-head-identity-')); roots.push(root); initProjectTree(root);
    const store = new CardService(root);
    const child = store.create({ type: 'code', parent: 'project', title: 'child', bootstrap_content: 'brief', created_by: 'analyst' });
    const runner = new AgentExecutor({ cardId: 'project', store, workflows: TEST_RUNTIME_WORKFLOWS } as never, {} as never) as unknown as {
      captureReviewerSnapshot(id: string, records: readonly string[]): unknown;
      reviewerStaleReason(id: string, before: unknown, records: readonly string[]): string | null;
    };
    const before = runner.captureReviewerSnapshot('project', ['brief.md']);
    const definition = {filename:'brief.md'};
    const current = target === 'card' ? cardHeadFile(root, child.id) : cardRecordHeadFile(root, child.id, definition);
    const previous = target === 'card' ? cardPreviousHeadFile(root, child.id) : cardRecordPreviousHeadFile(root, child.id, definition);
    const selected = JSON.parse(readFileSync(current, 'utf8'));
    publishHeadFile(current, previous, Buffer.from(JSON.stringify({ ...selected, head_id: randomUUID() }) + '\n'), 'replacement');
    expect(runner.reviewerStaleReason('project', before, ['brief.md'])).toContain('changed during review');
    expect(store.read(child.id)?.version_seq).toBe(1);
  });
  it.each(['project', 'child'] as const)('review freshness observes a %s enqueue/remove round trip with unchanged ordinary history', target => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-review-queue-freshness-'));
    roots.push(root); initProjectTree(root);
    const store = new CardService(root);
    const child = store.create({ type: 'code', parent: 'project', title: 'reviewed child', bootstrap_content: 'brief', created_by: 'analyst' });
    const runner = new AgentExecutor({ cardId: 'project', store, workflows: TEST_RUNTIME_WORKFLOWS } as never, {} as never) as unknown as {
      captureReviewerSnapshot(id: string, records: readonly string[]): unknown;
      reviewerStaleReason(id: string, before: unknown, records: readonly string[]): string | null;
    };
    const id = target === 'project' ? 'project' : child.id;
    const history = store.listCardVersions(id);
    const before = runner.captureReviewerSnapshot('project', ['brief.md']);
    expect(runner.reviewerStaleReason('project', before, ['brief.md'])).toBeNull();
    const notice = { id: '00000000-0000-4000-8000-000000000001', content: 'review context', created_at: '2026-10-02T00:00:00.000Z' };
    store.enqueueNotification(id, notice);
    expect(runner.reviewerStaleReason('project', before, ['brief.md'])).toContain('changed during review');
    const enqueued = runner.captureReviewerSnapshot('project', ['brief.md']);
    store.removeNotifications(id, [notice.id]);
    expect(store.read(id)?.pending_notifications).toEqual([]);
    expect(store.listCardVersions(id)).toEqual(history);
    expect(runner.reviewerStaleReason('project', before, ['brief.md'])).toContain('changed during review');
    expect(runner.reviewerStaleReason('project', enqueued, ['brief.md'])).toContain('changed during review');
  });
  it.each(gateCases)('preserves %s/%s admission and A→B→A mutable freshness on real heads', (mode, gate) => {
    const root=mkdtempSync(join(tmpdir(),'saivage-record-gates-')); roots.push(root); initProjectTree(root);
    const store=new CardService(root); store.acceptRecord('project','status.md','baseline',{ kind: 'agent', agent: 'analyst' });
    store.openRecord('project','status.md'); store.editRecord('project','status.md','A');
    const runner=new AgentNodeExecution({cardId:'project',store} as never,{} as never) as unknown as RecordMethods;
    const node={execution:{kind:'agent'},initializeRecords:[],requirements:[{mode,gate,definition:{name:'status.md'}}]};
    runner.prepareRecordRequirements(node);
    const baseline=new Map([['status.md',runner.captureRecordHead('status.md') as {revision:number;headId:string}]]);
    const initial=runner.validateRecords(node,baseline);
    if(mode==='clean'||gate==='updated') expect(initial).toHaveProperty('violations');
    else expect(initial).toHaveProperty('candidates');
    if(mode==='clean') store.editRecord('project','status.md','A');
    store.editRecord('project','status.md','B'); store.editRecord('project','status.md','A');
    expect(runner.validateRecords(node,baseline)).toHaveProperty('candidates');
    const result=store.readRecordCurrent('project','status.md');
    expect(result).toMatchObject({kind:'found',value:{projection:{accepted:{source_version:1,content:'baseline'},draft:{content:'A'}}}});
    const history=store.readRecordHistory('project','status.md');
    expect(history.kind==='found'&&history.value.catalog.versions.map(({version})=>version)).toEqual([1]);
  });
  it('treats only the concrete type as an absent candidate or cleanup target', () => {
    const node={execution:{kind:'agent',agent:TEST_RUNTIME_WORKFLOWS.agents.get('reviewer')!}};
    const absentStore = { readRecordCurrent: jest.fn(() => ({kind:'found',value:{projection:null}})), discardRecord: jest.fn() };
    const absent = new AgentNodeExecution({ cardId: 'project', store: absentStore } as never, {} as never) as unknown as RecordMethods;
    expect(absent.captureRecordHead('status.md')).toBeNull();
    expect(() => absent.discardWrittenRecords(node,new Set(['review.md']))).not.toThrow();
    expect(absentStore.discardRecord).not.toHaveBeenCalled();

    const hostile = new Error('HOSTILE_AGENT_RECORD_READ');
    const failedStore = { readRecordCurrent: jest.fn(() => { throw hostile; }), discardRecord: jest.fn() };
    const failed = new AgentNodeExecution({ cardId: 'project', store: failedStore } as never, {} as never) as unknown as RecordMethods;
    expect(() => failed.captureRecordHead('status.md')).toThrow(hostile);
    expect(() => failed.discardWrittenRecords(node,new Set(['review.md']))).toThrow(hostile);
  });

  it('closes updated requirements in declaration order and retains close returns without rereading',()=>{
    const trace:string[]=[];
    const store={readRecordCurrent:jest.fn(),closeRecord:jest.fn((_card:string,name:string)=>{trace.push(name);const sourceVersion=({['alpha.md']:1,['beta.md']:2})[name]!+1;return{revision:sourceVersion,currentUrl:`record:///${name}?card=project`,accepted:{source_version:sourceVersion}};})};
    const runner=new AgentNodeExecution({cardId:'project',store} as never,{} as never) as unknown as RecordMethods;
    const requirements=['alpha.md','beta.md'].map((name)=>({mode:'continue',gate:'updated',definition:{name}}));
    const agent={name:'worker',tools:[resolveRuntimeTool('card','write',[{kind:'record',scopes:['self'],patterns:requirements.map(({definition})=>definition.name)}])]};
    const candidates=new Map(requirements.map(({definition},index)=>[definition.name,{currentUrl:`record:///${definition.name}?card=project`,revision:index+1,state:'open',draft:{content:'accepted',version:1,target_version:1}}]));
    expect(runner.closeAcceptedRecords({nodeId:'work',execution:{kind:'agent',agent},requirements},candidates,new Set())).toEqual([
      {name:'alpha.md',url:'record:///alpha.md?card=project&v=2',version:2},
      {name:'beta.md',url:'record:///beta.md?card=project&v=3',version:3},
    ]);
    expect(trace).toEqual(['alpha.md','beta.md']);
    expect(store.readRecordCurrent).not.toHaveBeenCalled();
  });

  it('stops on the first outcome-unknown close and never reads or closes a later requirement',()=>{
    const failure=new PublicationOutcomeUnknownError();
    const store={readRecordCurrent:jest.fn(),closeRecord:jest.fn((_card:string,name:string)=>{if(name==='alpha.md')throw failure;throw new Error('LATER_CLOSE_REACHED');})};
    const runner=new AgentNodeExecution({cardId:'project',store} as never,{} as never) as unknown as RecordMethods;
    const requirements=['alpha.md','beta.md'].map((name)=>({mode:'continue',gate:'updated',definition:{name}}));
    const agent={name:'worker',tools:[resolveRuntimeTool('card','write',[{kind:'record',scopes:['self'],patterns:requirements.map(({definition})=>definition.name)}])]};
    const candidates=new Map(requirements.map(({definition},index)=>[definition.name,{currentUrl:`record:///${definition.name}?card=project`,revision:index+1,state:'open',draft:{content:'accepted',version:1,target_version:1}}]));
    expect(()=>runner.closeAcceptedRecords({nodeId:'work',execution:{kind:'agent',agent},requirements},candidates,new Set())).toThrow(failure);
    expect(store.closeRecord).toHaveBeenCalledTimes(1);
    expect(store.readRecordCurrent).not.toHaveBeenCalled();
  });

  it('applies exists and updated gates against non-empty effective content and exact head stamps', () => {
    const projections = new Map([
      ['closed.md', { headId:'11111111-1111-4111-8111-111111111111', revision: 4, currentUrl: 'record:///closed.md?card=project', state: 'closed', accepted: { content: 'accepted' }, draft: null }],
      ['open.md', { headId:'22222222-2222-4222-8222-222222222222', revision: 6, currentUrl: 'record:///open.md?card=project', state: 'open', accepted: { content: 'old' }, draft: { content: 'new', version:2,target_version:2 } }],
      ['empty.md', { headId:'33333333-3333-4333-8333-333333333333', revision: 3, currentUrl: 'record:///empty.md?card=project', state: 'open', accepted: { content: 'old' }, draft: { content: '' } }],
    ]);
    const store={readRecordCurrent:jest.fn((_card:string,name:string)=>({kind:'found',value:{projection:projections.get(name)??null}}))};
    const runner=new AgentNodeExecution({cardId:'project',store} as never,{} as never) as unknown as RecordMethods;
    const node={execution:{kind:'agent'},requirements:[
      {mode:'continue',gate:'exists',definition:{name:'closed.md'}},
      {mode:'continue',gate:'updated',definition:{name:'open.md'}},
      {mode:'continue',gate:'exists',definition:{name:'empty.md'}},
    ]};
    expect(runner.validateRecords(node,new Map([['closed.md',{revision:4,headId:'11111111-1111-4111-8111-111111111111'}],['open.md',{revision:5,headId:'11111111-1111-4111-8111-111111111111'}],['empty.md',{revision:2,headId:'11111111-1111-4111-8111-111111111111'}]]))).toEqual({violations:["Required record 'record:///empty.md?card=project' is missing, empty or document 0; authored content is required."]});
  });

  it('prepares only clean requirements by discard then open and captures the post-preparation exact head', () => {
    const openProjection={revision:2,state:'open',draft:{content:'old'}};
    const discardRecord=jest.fn((_cardId:string,_name:string)=>({revision:3}));
    const openRecord=jest.fn((_cardId:string,_name:string)=>({revision:4}));
    const readRecordCurrent=jest.fn()
      .mockReturnValueOnce({kind:'found',value:{projection:openProjection}})
      .mockReturnValue({kind:'found',value:{projection:{revision:4,headId:'11111111-1111-4111-8111-111111111111'}}});
    const runner=new AgentNodeExecution({cardId:'project',store:{readRecordCurrent,discardRecord,openRecord}} as never,{} as never) as unknown as RecordMethods;
    runner.prepareRecordRequirements({initializeRecords:[],requirements:[
      {mode:'clean',gate:'updated',definition:{name:'clean.md'}},
      {mode:'continue',gate:'exists',definition:{name:'continue.md'}},
    ]});
    expect(readRecordCurrent).toHaveBeenCalledWith('project','clean.md');
    expect(discardRecord).toHaveBeenCalledWith('project','clean.md');
    expect(openRecord).toHaveBeenCalledWith('project','clean.md');
    expect(runner.captureRecordHead('clean.md')).toEqual({revision:4,headId:'11111111-1111-4111-8111-111111111111'});
  });

  it('closes an edit-only continue-exists resumed draft under its self record capability', () => {
    const closeRecord=jest.fn((_card:string,name:string,writer:string)=>({revision:8,currentUrl:`record:///${name}?card=project`,accepted:{source_version:8,author: { kind: 'agent', agent: writer }}}));
    const runner=new AgentNodeExecution({cardId:'project',store:{closeRecord}} as never,{} as never) as unknown as RecordMethods;
    const requirement={mode:'continue',gate:'exists',definition:{name:'resume.md'}};
    const node={execution:{kind:'agent',agent:{name:'worker',tools:[resolveRuntimeTool('card','edit',[{kind:'record',scopes:['self'],patterns:['resume.md']}])]}},requirements:[requirement]};
    const candidate={revision:7,currentUrl:'record:///resume.md?card=project',state:'open',draft:{content:'resumed',version:1,target_version:1}};
    expect(runner.closeAcceptedRecords(node,new Map([['resume.md',candidate]]),new Set())).toEqual([{name:'resume.md',url:'record:///resume.md?card=project&v=8',version:8}]);
    expect(closeRecord).toHaveBeenCalledWith('project','resume.md','worker');
  });

  it('closes required records first and free records in sorted order, stopping at the first free failure', () => {
    const trace:string[]=[];
    const nextHead=new Map([['required.md',3],['free-a.md',5],['free-b.md',6],['free-c.md',7]]);const closeRecord=jest.fn((_card:string,name:string)=>{trace.push(name);if(name==='free-b.md')throw new Error('FREE_CLOSE_FAILED');const revision=nextHead.get(name)!;return{revision,currentUrl:`record:///${name}?card=project`,accepted:{source_version:revision}};});
    const open=(name:string,head:number)=>({revision:head,currentUrl:`record:///${name}?card=project`,state:'open',draft:{content:name,version:1,target_version:1}});
    const values=new Map([['free-a.md',open('free-a.md',4)],['free-b.md',open('free-b.md',5)],['free-c.md',open('free-c.md',6)]]);
    const store={closeRecord,readRecordCurrent:jest.fn((_card:string,name:string)=>({kind:'found',value:{projection:values.get(name)??null}}))};
    const runner=new AgentNodeExecution({cardId:'project',store} as never,{} as never) as unknown as RecordMethods;
    const node={execution:{kind:'agent',agent:{name:'worker',tools:[resolveRuntimeTool('card','write',[{kind:'record',scopes:['self'],patterns:['*.md']}])]}},requirements:[{mode:'continue',gate:'exists',definition:{name:'required.md'}}]};
    expect(()=>runner.closeAcceptedRecords(node,new Map([['required.md',open('required.md',2)]]),new Set(['free-c.md','free-b.md','free-a.md']))).toThrow('FREE_CLOSE_FAILED');
    expect(trace).toEqual(['required.md','free-a.md','free-b.md']);
  });
});
import { resolveRuntimeTool } from '../../../src/tools/tool-api.js';
