import { typedPromptRoot } from '../helpers/system-template-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { admitRecordMutation,mutateRecord,preflightAnalystRecordWrite } from '../../src/application/record-mutation-service.js';
import { cardRecordHeadFile } from '../../src/persistence/layout.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/index.js';
import { CardService, initProjectTree, TEST_WORKFLOWS } from '../helpers/canonical-project.js';
import { CardService as ConfiguredCardService } from '../../src/cards/card-service.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { workflowResult } from '../helpers/workflow-result.js';
import { setRecordWriteGrants } from '../helpers/capability-grants.js';

const roots: string[] = [];
afterEach(() => { jest.restoreAllMocks(); while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'saivage-record-mutation-'));
  roots.push(root);
  initProjectTree(root);
  return { root, cards: new CardService(root) };
}
const dynamicDefinition = (filename: string) => ({ filename, format: 'markdown' as const, schema: 'authored-record.v1', bootstrap: false, declared: false });
const DENIAL_CASES:Array<[string,'active'|'cancelled'|null,'analyst'|'card_agent',string|undefined,boolean,boolean]>=[
  ['card_not_active',null,'analyst',undefined,true,true],
  ['writer_not_authorized','active','card_agent','card-a',true,true],
  ['writer_not_authorized','active','analyst',undefined,false,true],
  ['tool_not_authorized','active','analyst',undefined,true,false],
  ['lifecycle_unsupported','cancelled','analyst',undefined,true,true],
];

const analystAuthority = { author: { kind: 'agent' as const, agent: 'analyst' }, authority: {anchorCardId: null, tools: TEST_WORKFLOWS.analyst.tools} };
const cardAuthority = (cards: Pick<CardService,'workflows'>, agent: string) => ({anchorCardId:'project',tools:cards.workflows.agents.get(agent)!.tools});
const analystPreflightRequest = { ...analystAuthority, path: 'record:///brief.md?card=project', operation: 'write' as const, surface: 'analyst' as const, agentName: 'analyst' as const, requiredTools: ['write', 'webfetch'] as const };

function preflightHarness(cards: CardService, read: () => ReturnType<CardService['read']>, classifyCurrentRecord: () => ReturnType<CardService['classifyCurrentRecord']>) {
  jest.spyOn(cards, 'read').mockImplementation(read);
  jest.spyOn(cards, 'classifyCurrentRecord').mockImplementation(classifyCurrentRecord);
  const openRecord = jest.spyOn(cards, 'openRecord');
  const editRecord = jest.spyOn(cards, 'editRecord');
  const closeRecord = jest.spyOn(cards, 'closeRecord');
  const fetchSpy = jest.spyOn(globalThis, 'fetch');
  const result = preflightAnalystRecordWrite(cards, analystPreflightRequest);
  expect(openRecord).not.toHaveBeenCalled();
  expect(editRecord).not.toHaveBeenCalled();
  expect(closeRecord).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  return result;
}

describe('Analyst record preflight', () => {
  it('classifies admission denial as denied without write or network effects', () => {
    const { cards } = setup();
    expect(preflightHarness(cards, () => null, () => { throw new Error('CLASSIFIER_MUST_NOT_RUN'); })).toMatchObject({ ok: false, audit_outcome: 'denied', result: { data: { code: 'record_mutation_denied', reason: 'card_not_active' } } });
  });

  it('classifies an open record conflict as an error without write or network effects', () => {
    const { cards } = setup();
    const card = cards.read('project')!;
    const opened = cards.openRecord('project', 'brief.md');
    expect(preflightHarness(cards, () => card, () => ({ kind: 'present', projection: opened }))).toMatchObject({ ok: false, audit_outcome: 'error', result: { data: { code: 'record_open_conflict', current_head: opened.revision } } });
  });

  it('classifies card-read failure as an error without write or network effects', () => {
    const { cards } = setup();
    expect(preflightHarness(cards, () => { throw new Error('card read failed'); }, () => { throw new Error('CLASSIFIER_MUST_NOT_RUN'); })).toMatchObject({ ok: false, audit_outcome: 'error', result: { data: { code: 'current_state_unavailable', resource: 'card' } } });
  });

  it('classifies record-read failure as an error without write or network effects', () => {
    const { cards } = setup();
    const card = cards.read('project')!;
    expect(preflightHarness(cards, () => card, () => { throw new Error('record read failed'); })).toMatchObject({ ok: false, audit_outcome: 'error', result: { data: { code: 'current_state_unavailable', resource: 'authored_record' } } });
  });

  it('allows an admitted record without write or network effects', () => {
    const { cards } = setup();
    const card = cards.read('project')!;
    const classification = cards.classifyCurrentRecord(card, 'brief.md');
    expect(preflightHarness(cards, () => card, () => classification)).toEqual({ ok: true });
  });
});

describe('card-agent record mutation', () => {
  it('consumes bound same-clause grants for generic nonself acceptance, not reconstructed role permissions', () => {
    const { root } = setup();
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    setRecordWriteGrants(config.agents.planner!, [
      {kind:'record',scopes:['self'],patterns:['status.md']},
      {kind:'record',scopes:['children'],patterns:['brief.md','design-*.md']},
    ]);
    const cards = new ConfiguredCardService(root,compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }));
    const child = cards.create({type:'goal',parent:'project',title:'Assignment',bootstrap_content:'original',bootstrap_author:{kind:'card-agent',agent:'planner',card_id:'project'},created_by:'planner'});
    const authority = cardAuthority(cards,'planner');
    const written = jest.fn();
    const request = {surface:'card_agent' as const,agentName:'planner',authority,requiredTools:['write'] as const,operation:'write' as const,onRecordWritten:written};
    expect(mutateRecord(cards,{...request,path:`record:///status.md?card=${child.id}`,content:'not granted'})).toMatchObject({kind:'rejected',data:{reason:'writer_not_authorized'}});
    expect(mutateRecord(cards,{...request,path:'record:///brief.md?card=project',content:'not granted'})).toMatchObject({kind:'rejected',data:{reason:'writer_not_authorized'}});
    // The same agent name cannot recover a missing selected write tool from configuration.
    expect(mutateRecord(cards,{...request,authority:{...authority,tools:authority.tools.filter(t=>t.name!=='write')},path:`record:///brief.md?card=${child.id}`,content:'not selected'})).toMatchObject({kind:'rejected',data:{reason:'tool_not_authorized'}});
    for (const name of ['brief.md','design-plan.md']) {
      const result = mutateRecord(cards,{...request,path:`record:///${name}?card=${child.id}`,content:`new ${name}`});
      expect(result).toMatchObject({kind:'applied',data:{surface:'card_acceptance',state:'closed',propagation:{ok:true},target_version:null}});
      const current=cards.readRecordCurrent(child.id,name);
      expect(current.kind==='found'&&current.value.projection?.accepted?.author).toEqual({kind:'card-agent',agent:'planner',card_id:'project'});
    }
    expect(written).not.toHaveBeenCalled();
    expect(cards.read(child.id)!.lifecycle.status).toBe('backlog');
    const own=mutateRecord(cards,{...request,path:'record:///status.md?card=project',content:'own draft'});
    expect(own).toMatchObject({kind:'applied',data:{surface:'card_agent',state:'open'}});
    expect(written).toHaveBeenCalledTimes(1);expect(written).toHaveBeenCalledWith('status.md');
  });

  it.each(['running','done','failed','cancelled'] as const)('refuses nonself %s before any accepted publication', status => {
    const {cards}=setup();
    const child=cards.create({type:'goal',parent:'project',title:'Target',bootstrap_content:'original',created_by:'analyst'});
    if(status==='cancelled') cards.setStatus(child.id,'cancelled');
    else {
      cards.setStatus(child.id,'running');
      if(status!=='running')cards.commitActivationOutcome(child.id,{status,summary:status,result:workflowResult(status==='done'?'DONE':'FAILED',status)},new Date().toISOString());
    }
    const before=cards.readRecordCurrent(child.id,'brief.md');
    const accept=jest.spyOn(cards,'acceptRecord');
    const result=mutateRecord(cards,{surface:'card_agent',agentName:'planner',authority:cardAuthority(cards,'planner'),requiredTools:['write'],operation:'write',path:`record:///brief.md?card=${child.id}`,content:'replacement'});
    expect(result).toMatchObject({kind:'rejected',data:{reason:'lifecycle_unsupported'}});
    expect(accept).not.toHaveBeenCalled();expect(cards.readRecordCurrent(child.id,'brief.md')).toEqual(before);
  });

  it('refuses another card draft without adopting/discarding it and keeps known partial propagation honest', () => {
    const {cards}=setup();
    const child=cards.create({type:'goal',parent:'project',title:'Target',bootstrap_content:'original',created_by:'analyst'});
    const request={surface:'card_agent' as const,agentName:'planner',authority:cardAuthority(cards,'planner'),requiredTools:['write'] as const,operation:'write' as const,path:`record:///brief.md?card=${child.id}`,content:'replacement'};
    cards.openRecord(child.id,'brief.md');cards.editRecord(child.id,'brief.md','other draft');
    expect(mutateRecord(cards,request)).toMatchObject({kind:'rejected',data:{code:'record_open_conflict'}});
    cards.discardRecord(child.id,'brief.md');
    const result=mutateRecord(cards,request,()=>({ok:false,partial:true,error:'known lifecycle failure'}));
    expect(result).toMatchObject({kind:'applied',data:{surface:'card_acceptance',propagation:{ok:false,partial:true}}});
    const current=cards.readRecordCurrent(child.id,'brief.md');expect(current.kind==='found'&&current.value.projection?.accepted?.content).toBe('replacement');
    const unknown=new PublicationOutcomeUnknownError();
    jest.spyOn(cards,'acceptRecord').mockImplementation(()=>{throw unknown;});
    const followup=jest.fn(()=>({ok:true as const}));
    expect(()=>mutateRecord(cards,{...request,content:'uncertain'},followup)).toThrow(unknown);
    expect(followup).not.toHaveBeenCalled();
  });
  it.each(['cancelled', 'writer', 'write', 'edit'] as const)('keeps %s denial effect-free after CHANGED support', (gate) => {
    const { root } = setup(); const config = structuredClone(TEST_SAIVAGE_CONFIG);
    if (gate === 'writer') setRecordWriteGrants(config.agents.analyst!, []);
    if (gate === 'write' || gate === 'edit') config.agents.analyst!.capabilities.grants = config.agents.analyst!.capabilities.grants.map((grant) => ({ ...grant, tools: grant.tools.filter((tool) => tool !== gate) })).filter((grant) => grant.tools.length > 0);
    const cards = new ConfiguredCardService(root, compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }));
    if (gate !== 'cancelled') {
      cards.setStatus('project', 'running');
      cards.commitActivationOutcome('project', { status: 'blocked', summary: 'blocked', result: workflowResult('BLOCKED', 'blocked') }, '2026-10-02T00:00:00.000Z');
    }
    cards.setStatus('project', gate === 'cancelled' ? 'cancelled' : 'changed');
    const before = cards.readRecordCurrent('project', 'brief.md'); const cardBefore = cards.read('project');
    const open = jest.spyOn(cards, 'openRecord'); const edit = jest.spyOn(cards, 'editRecord'); const close = jest.spyOn(cards, 'closeRecord'); const propagate = jest.fn(() => ({ ok: true as const }));
    const operation = gate === 'edit' ? 'edit' : 'write';
    const request: Parameters<typeof mutateRecord>[1] = operation === 'edit'
      ? { ...analystPreflightRequest, authority:{anchorCardId:null,tools:cards.workflows.analyst.tools}, operation, requiredTools: [operation], oldString: 'Goal', newString: 'denied' }
      : { ...analystPreflightRequest, authority:{anchorCardId:null,tools:cards.workflows.analyst.tools}, operation, requiredTools: [operation], content: 'denied' };
    expect(mutateRecord(cards, request, propagate)).toMatchObject({ kind: 'rejected', data: { code: 'record_mutation_denied', reason: gate === 'cancelled' ? 'lifecycle_unsupported' : gate === 'writer' ? 'writer_not_authorized' : 'tool_not_authorized' } });
    for (const spy of [open, edit, close, propagate]) expect(spy).not.toHaveBeenCalled();
    expect(cards.readRecordCurrent('project', 'brief.md')).toEqual(before); expect(cards.read('project')).toEqual(cardBefore);
  });

  it.each(['write', 'edit'] as const)('returns invalid %s targets before every state/effect operation', (operation) => {
    const { cards } = setup();
    const read = jest.spyOn(cards, 'read');
    const classify = jest.spyOn(cards, 'classifyCurrentRecord');
    const open = jest.spyOn(cards, 'openRecord');
    const edit = jest.spyOn(cards, 'editRecord');
    const close = jest.spyOn(cards, 'closeRecord');
    const written = jest.fn(); const propagate = jest.fn(() => ({ ok: true as const }));
    for (const [path, error] of [
      ['record:///brief.md', 'Invalid record URL.'],
      ['record:///%ZZ?card=project', 'Invalid record URL encoding.'],
      ['record:///brief.md?card=project&v=1', 'Historical record URLs cannot be mutated.'],
    ]) {
      const request = operation === 'edit'
        ? { ...analystPreflightRequest, path: path!, operation, oldString: 'old', newString: 'new', onRecordWritten: written }
        : { ...analystPreflightRequest, path: path!, operation, content: 'changed', onRecordWritten: written };
      for (const surface of ['analyst', 'card_agent'] as const) {
        expect(mutateRecord(cards, { ...request, surface }, propagate)).toEqual({ kind: 'rejected', error, data: { code: 'record_mutation_invalid_target', operation } });
      }
      expect(preflightAnalystRecordWrite(cards, request)).toMatchObject({ ok: false, audit_outcome: 'error', result: { data: { code: 'record_mutation_invalid_target', operation } } });
    }
    for (const spy of [read, classify, open, edit, close, written, propagate]) expect(spy).not.toHaveBeenCalled();
  });

  it('preserves unexpected parser error identity without reading state', () => {
    const { cards } = setup(); const read = jest.spyOn(cards, 'read');
    const fault = new Error('decoder fault');
    jest.spyOn(globalThis, 'decodeURIComponent').mockImplementation(() => { throw fault; });
    let caught: unknown;
    try { admitRecordMutation(cards, analystPreflightRequest); } catch (error) { caught = error; }
    expect(caught).toBe(fault);
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['read', 'classifyCurrentRecord', 'acceptRecord'] as const)('preserves publication uncertainty from %s without follow-up', (method) => {
    const { cards } = setup(); const unknown = new PublicationOutcomeUnknownError();
    const calls: string[] = [];
    for (const name of ['read', 'classifyCurrentRecord', 'acceptRecord'] as const) {
      const original = cards[name].bind(cards) as (...args: any[]) => any;
      jest.spyOn(cards, name).mockImplementation(((...args: any[]) => {
        calls.push(name); if (name === method) throw unknown; return original(...args);
      }) as never);
    }
    const propagate = jest.fn(() => ({ ok: true as const }));
    let caught: unknown;
    try { mutateRecord(cards, { ...analystPreflightRequest, content: 'changed' }, propagate); } catch (error) { caught = error; }
    expect(caught).toBe(unknown);
    expect(calls.at(-1)).toBe(method); expect(propagate).not.toHaveBeenCalled();
  });

  it('lets unexpected mutation errors escape unchanged', () => {
    const { cards } = setup(); const fault = new Error('mutation fault');
    jest.spyOn(cards, 'acceptRecord').mockImplementation(() => { throw fault; });
    const close = jest.spyOn(cards, 'closeRecord');
    let caught: unknown;
    try { mutateRecord(cards, { ...analystPreflightRequest, content: 'changed' }); } catch (error) { caught = error; }
    expect(caught).toBe(fault);
    expect(close).not.toHaveBeenCalled();
  });

  it('keeps complete record corruption unavailable rather than relabeling it invalid target', () => {
    const { root, cards } = setup();
    const before = cards.readRecordCurrent('project', 'brief.md');
    if (before.kind !== 'found') throw new Error('Expected fixture record.');
    appendFileSync(cardRecordHeadFile(root, 'project', before.value.definition), '{"malformed":true}\n');
    expect(() => cards.readRecordCurrent('project', 'brief.md')).toThrow();
    expect(mutateRecord(cards, { ...analystPreflightRequest, content: 'changed' })).toMatchObject({
      kind: 'rejected', data: { code: 'current_state_unavailable', resource: 'authored_record', restart_required: true },
    });
  });
  it.each(DENIAL_CASES)('returns %s before definition or record classification', (reason,state,surface,cardId,writerAllowed,toolAllowed) => {
    const {cards}=setup();const reached=cards.read('project')!;const card=state==='cancelled'?{...reached,lifecycle:{status:'cancelled' as const,result:null,error:null,completed_at:null}}:reached;
    const classifyCurrentRecord=jest.fn(()=>{throw new Error('CLASSIFIER_MUST_NOT_RUN');});
    const configured={tools:toolAllowed?[{name:'write',resources:writerAllowed?[{kind:'record',scopes:['all'],patterns:[{source:'brief.md',matcher:/^brief\.md$/u}]}]:[]}]:[]};
    const store={read:jest.fn(()=>state===null?null:card),classifyCurrentRecord,workflows:{analyst:configured,agents:new Map([['planner',configured]])}} as never;
     const result=admitRecordMutation(store,{...analystAuthority,authority:{anchorCardId:cardId??null,tools: configured.tools.map((tool)=>({...tool,resources:tool.resources.map((resource)=>({...resource,scopes:cardId?['self']:resource.scopes}))})) as never},path:'record:///brief.md?card=project',operation:'write',surface,agentName:surface==='analyst'?'analyst':'planner',requiredTools:['write']});
    expect(result).toMatchObject({kind:'rejected',data:{code:'record_mutation_denied',reason}});expect(classifyCurrentRecord).not.toHaveBeenCalled();
  });

  it('creates and repeatedly edits a glob-authorized free record independently of requirements', () => {
    const { cards } = setup();
    const written = jest.fn();
    const path = 'record:///review-notes-1.md?card=project';
    const first = mutateRecord(cards, { path, operation: 'write', content: 'first', surface: 'card_agent', agentName: 'reviewer', authority: cardAuthority(cards,'reviewer'), requiredTools: ['write'], onRecordWritten: written });
    expect(first).toMatchObject({ kind: 'applied', data: { state: 'open', revision: 2, current_url: path, accepted_version_url: null } });
    const second = mutateRecord(cards, { path, operation: 'edit', oldString: 'first', newString: 'second', surface: 'card_agent', agentName: 'reviewer', authority: cardAuthority(cards,'reviewer'), requiredTools: ['edit'], onRecordWritten: written });
    expect(second).toMatchObject({ kind: 'applied', data: { state: 'open', revision: 3, current_url: path, accepted_version_url: null } });
    const current=cards.readRecordCurrent('project','review-notes-1.md');expect(current.kind==='found'&&current.value.projection?.draft?.content).toBe('second');
    expect(written).toHaveBeenNthCalledWith(1, 'review-notes-1.md');
    expect(written).toHaveBeenNthCalledWith(2, 'review-notes-1.md');
  });

  it('rejects glob mismatch and historical URLs before any dynamic namespace effect', () => {
    const { root, cards } = setup();
    const deniedName = 'status-notes.md';
    expect(mutateRecord(cards, { path: `record:///${deniedName}?card=project`, operation: 'write', content: 'no', surface: 'card_agent', agentName: 'reviewer', authority: cardAuthority(cards,'reviewer'), requiredTools: ['write'] })).toMatchObject({ kind: 'rejected', data: { code: 'record_mutation_denied', reason: 'writer_not_authorized' } });
    expect(existsSync(cardRecordHeadFile(root, 'project', dynamicDefinition(deniedName)))).toBe(false);

    const historicalName = 'review-history.md';
    expect(mutateRecord(cards, { path: `record:///${historicalName}?card=project&v=1`, operation: 'write', content: 'no', surface: 'card_agent', agentName: 'reviewer', authority: cardAuthority(cards,'reviewer'), requiredTools: ['write'] })).toEqual({ kind: 'rejected', error: 'Historical record URLs cannot be mutated.', data: { code: 'record_mutation_invalid_target', operation: 'write' } });
    expect(existsSync(cardRecordHeadFile(root, 'project', dynamicDefinition(historicalName)))).toBe(false);
  });

  it('exposes crash-left open content, conflicts with Analyst mutation, and lets a later authorized activation reuse and close it', () => {
    const { root } = setup();
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    for (const grant of config.agents.planner!.capabilities.grants)
      if (grant.tools.some((name)=>['write','edit'].includes(name)))
        grant.resources!.push({kind:'record',scopes:['self'],patterns:['brief.md']});
    const cards = new ConfiguredCardService(root, compileProjectWorkflows(config, { defaultPromptRoot: typedPromptRoot }));
    const path='record:///brief.md?card=project';
    expect(mutateRecord(cards,{path,operation:'write',content:'interrupted draft',surface:'card_agent',agentName:'planner',authority:cardAuthority(cards,'planner'),requiredTools:['write']})).toMatchObject({kind:'applied',data:{state:'open'}});
    cards.setStatus('project', 'running');
    cards.commitActivationOutcome('project', { status: 'blocked', summary: 'blocked', result: workflowResult('BLOCKED', 'blocked') }, '2026-10-02T00:00:00.000Z');
    cards.setStatus('project', 'changed');
    const current=cards.readRecordCurrent('project','brief.md');expect(current.kind==='found'&&current.value.projection?.draft?.content).toBe('interrupted draft');
    expect(mutateRecord(cards,{...analystAuthority,path,operation:'write',content:'analyst replacement',surface:'analyst',agentName:'analyst',requiredTools:['write']})).toMatchObject({kind:'rejected',data:{code:'record_open_conflict'}});
    expect(mutateRecord(cards,{...analystAuthority,path,operation:'edit',oldString:'interrupted',newString:'stolen',surface:'analyst',agentName:'analyst',requiredTools:['edit']})).toMatchObject({kind:'rejected',data:{code:'record_open_conflict'}});
    expect(cards.readRecordCurrent('project', 'brief.md')).toEqual(current);
    expect(cards.read('project')!.lifecycle.status).toBe('changed');
    const resumed=mutateRecord(cards,{path,operation:'edit',oldString:'interrupted',newString:'resumed',surface:'card_agent',agentName:'planner',authority:cardAuthority(cards,'planner'),requiredTools:['edit']});
    expect(resumed).toMatchObject({kind:'applied',data:{state:'open'}});
    if(resumed.kind !== 'applied')throw new Error('Expected resumed mutation success.');
    const closed=cards.closeRecord('project','brief.md','planner');
    expect(closed).toMatchObject({state:'closed',accepted:{content:'resumed draft',author: { kind: 'card-agent', agent: 'planner', card_id:'project' }}});
  });
});
