import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CardsReadModelService } from '../../src/application/read-models/cards-read-model.js';
import { PublicationOutcomeUnknownError } from '../../src/contracts/publication-outcome.js';
import { AuthoredRecordNotFoundError } from '../../src/persistence/authored-record-files.js';
import { cardRecordHeadFile, cardHeadFile, cardHistoryFile } from '../../src/persistence/layout.js';
import type { CanonicalReadInstrumentation } from '../../src/persistence/growing-file.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { testRecordDefinition, testRecordDefinitions } from '../helpers/record-definitions.js';

const roots:string[]=[];
afterEach(()=>{while(roots.length)rmSync(roots.pop()!,{recursive:true,force:true});});
const input=(parent:string,title:string,type:'goal'|'code'='goal')=>({type,parent,title,bootstrap_content:`${title} token=ordinary-example`,created_by:'analyst' as const,bootstrap_author:{kind:'agent' as const,agent:'analyst'},depends_on:[]});
const paths=()=>{const value:string[]=[];const instrumentation:CanonicalReadInstrumentation={onRead:(path)=>value.push(path)};return{value,instrumentation};};
const cardPaths=(root:string,id:string)=>{const path=cardHeadFile(root,id);const head=JSON.parse(readFileSync(path,'utf8'));return[path,cardHistoryFile(root,id,head.ordinary.entry_id)];};

describe('exact Card operator resources',()=>{
  it('projects one ordered active hierarchy slice without child links or descendant reads',()=>{
    const root=mkdtempSync(join(tmpdir(),'saivage-card-api-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);
    const parent=cards.create(input('project','Parent'));const grandchild=cards.create(input(parent.id,'Grandchild','code'));
    const removed=cards.create(input('project','Removed'));const removedDescendant=cards.create(input(removed.id,'Removed descendant','code'));
    cards.deleteSubtrees([removed.id],()=>true);writeFileSync(cardHeadFile(root,removedDescendant.id),'{descendant-must-not-be-read}\n');
    const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});const read=paths();const response=model.getChildren('project',read.instrumentation);
    expect(response.body).toEqual({parent:{id:'project',title:expect.any(String),type:'project',status:'backlog',permitted_child_types:['goal','architecture','code','test','doc','data','research','ops']},children:[{id:parent.id,title:'Parent',type:'goal',status:'backlog',permitted_child_types:['goal','architecture','code','test','doc','data','research','ops']}]});
    expect(Object.keys((response.body as {children:object[]}).children[0]!)).toEqual(['id','title','type','status','permitted_child_types']);
    expect(read.value).toContain(cardHeadFile(root,'project')); expect(read.value).toContain(cardHeadFile(root,parent.id)); expect(read.value).toContain(cardHeadFile(root,removed.id));
    expect(read.value.filter((path)=>path===cardHeadFile(root,'project'))).toHaveLength(1);
    expect(read.value.filter((path)=>path===cardHeadFile(root,parent.id))).toHaveLength(1);
    expect(read.value.filter((path)=>path===cardHeadFile(root,removed.id))).toHaveLength(1);
    expect(read.value).not.toContain(cardHeadFile(root,grandchild.id));expect(read.value).not.toContain(cardHeadFile(root,removedDescendant.id));
  });

  it('proves an exact nested card through membership with one ancestor-chain read and no sibling reads',()=>{
    const root=mkdtempSync(join(tmpdir(),'saivage-card-exact-path-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);
    const parent=cards.create(input('project','Parent'));const sibling=cards.create(input('project','Sibling'));const target=cards.create(input(parent.id,'Target','code'));const other=cards.create(input(parent.id,'Other','code'));
    const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});const read=paths();

    expect(model.getCard(target.id,read.instrumentation).body).toMatchObject({card:{id:target.id}});
    expect(read.value).toEqual([...cardPaths(root,'project'),...cardPaths(root,parent.id),...cardPaths(root,target.id)]);
    expect(read.value).not.toContain(cardHeadFile(root,sibling.id));
    expect(read.value).not.toContain(cardHeadFile(root,other.id));
  });

  it('projects empty compiled child policy and fails fast when a card workflow is missing',()=>{
    const root=mkdtempSync(join(tmpdir(),'saivage-card-api-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);
    const leaf=cards.create(input('project','Leaf','code'));const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});
    expect(model.getChildren(leaf.id).body).toMatchObject({parent:{id:leaf.id,permitted_child_types:[]}});
    const missing={getCardChildren:()=>({kind:'found',value:{parent:cards.read(leaf.id),activeChildren:[]}}),workflows:{cardTypes:new Map()}};
    expect(()=>new CardsReadModelService(root,missing as never,{getRuntimeState:()=>null}).getChildren(leaf.id)).toThrow("No compiled workflow for card type 'code'.");
  });

  it('separates detail, definitions, and one latest closed record read',()=>{
    const root=mkdtempSync(join(tmpdir(),'saivage-card-api-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);const card=cards.create(input('project','Target'));
    const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});
    const detailRead=paths();const detail=model.getCard(card.id,detailRead.instrumentation);
    expect(detail.body).toMatchObject({card:{id:card.id,title:'Target'}});expect(detail.body).not.toHaveProperty('records');
    for(const field of ['children','depends_on','assigned_to','started_at','records','notes','pending_notifications','operator_summary'])expect((detail.body as {card:object}).card).not.toHaveProperty(field);
    expect(detailRead.value).toEqual([...cardPaths(root,'project'),...cardPaths(root,card.id)]);
    const descriptorRead=paths();const descriptors=model.listRecords(card.id,descriptorRead.instrumentation);
    expect(descriptors.body).toMatchObject({card_id:card.id,records:expect.arrayContaining([expect.objectContaining({name:'brief.md',bootstrap:true})])});
    const recordPaths=descriptorRead.value.filter((path)=>/\/records\/record-/.test(path));
    expect(new Set(recordPaths)).toEqual(new Set(testRecordDefinitions('goal').map((definition)=>cardRecordHeadFile(root,card.id,definition))));
    const recordRead=paths();const record=model.getRecord(card.id,'brief.md',recordRead.instrumentation);
    expect(record.body).toMatchObject({card_id:card.id,record:{name:'brief.md',revision:1,state:'closed',accepted:{content:'Target token=ordinary-example'},effective_content_source:'accepted'}});
    expect(recordRead.value.filter((path)=>path===cardRecordHeadFile(root,card.id,testRecordDefinition('brief.md','goal')))).toHaveLength(1);

    const baseline='Starting point\npassword: ordinary-example';
    cards.initializeRecord(card.id,'status.md',()=>baseline);
    expect(model.getRecord(card.id,'status.md').body).toMatchObject({record:{baseline:{content:baseline},effective_content_source:'baseline'}});
  });

  it('returns exact selected record content and diffs ordinary changes even on assignment-shaped lines',()=>{
    const root=mkdtempSync(join(tmpdir(),'saivage-card-api-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);const card=cards.create(input('project','Target'));const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});
    cards.acceptRecord(card.id,'status.md','mode=steady\ntoken=example-alpha',{ kind: 'agent', agent: 'analyst' });
    cards.openRecord(card.id,'status.md');
    cards.editRecord(card.id,'status.md','mode=steady\ntoken=example-bravo');
    expect(model.getRecord(card.id,'status.md').body).toMatchObject({record:{
      accepted:{content:'mode=steady\ntoken=example-alpha'},
      draft:{content:'mode=steady\ntoken=example-bravo'},
      effective_content_source:'draft',
    }});
    const draft=model.diffRecord(card.id,'status.md',{from:1,to:'current',view:'draft'});
    const effective=model.diffRecord(card.id,'status.md',{from:1,to:'current',view:'effective'});
    expect(draft).toMatchObject({statusCode:400,body:{error:'record_diff_view_unavailable',side:'from',view:'draft'}});
    expect(effective.body).toMatchObject({view:'effective',hunks:[{old_lines:2,new_lines:2,lines:['-mode=steady','-token=example-alpha','+mode=steady','+token=example-bravo']}]});

    cards.closeRecord(card.id,'status.md');
    cards.openRecord(card.id,'status.md');
    cards.editRecord(card.id,'status.md','mode=steady\ntoken=example-charlie');
    cards.closeRecord(card.id,'status.md');
    expect(model.getRecordVersion(card.id,'status.md',2).body).toMatchObject({
      artifact:{accepted:{content:'mode=steady\ntoken=example-bravo'}},
    });
    const accepted=model.diffRecord(card.id,'status.md',{from:2,to:3,view:'accepted'});
    expect(accepted.body).toMatchObject({view:'accepted',hunks:[{old_lines:2,new_lines:2,lines:['-mode=steady','-token=example-bravo','+mode=steady','+token=example-charlie']}]});

    cards.openRecord(card.id,'status.md');
    cards.editRecord(card.id,'status.md','mode=changed\ntoken=example-delta');
    const changed=model.diffRecord(card.id,'status.md',{from:3,to:'current',view:'effective'});
    expect(changed.body).toMatchObject({view:'effective',hunks:[{old_lines:2,new_lines:2,lines:['-mode=steady','-token=example-charlie','+mode=changed','+token=example-delta']}]});
  });

  it('projects ordinary multi-field history metadata and its genuine configured actor through catalog and selection', () => {
    const root=mkdtempSync(join(tmpdir(),'saivage-card-ordinary-history-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);const card=cards.create(input('project','Target'));const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});
    cards.editCard(card.id,{title:'Retitled'},'designer');
    const history=model.listHistory(card.id);if('statusCode'in history)throw new Error('Expected history.');
    expect(history.body.versions.map(({change})=>change)).toEqual([null,{summary:'title updated',changed_fields:['title'],actor:'designer'}]);
    const selected=model.getHistoryEntry(card.id,2);if('statusCode'in selected)throw new Error('Expected selected history.');
    expect(selected.body.artifact.change).toEqual(history.body.versions[1]!.change);
    expect(selected.body.artifact).not.toHaveProperty('entry_id');
    expect(JSON.stringify(selected.body.artifact)).not.toMatch(/change_reason|changed_at|changed_by_surface|resulting_version/);
  });

  it('omits queue-only history and projects cancellation as ordinary metadata only', () => {
    const root=mkdtempSync(join(tmpdir(),'saivage-card-public-history-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);const card=cards.create(input('project','Target'));const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});
    cards.enqueueNotification(card.id,{id:'11111111-1111-4111-8111-111111111111',content:'private notification body',created_at:'2026-09-09T00:00:00.000Z',source:'test'});
    cards.removeNotifications(card.id,['11111111-1111-4111-8111-111111111111']);
    cards.enqueueNotification(card.id,{id:'22222222-2222-4222-8222-222222222222',content:'second private body',created_at:'2026-09-09T00:00:01.000Z',source:'test'});
    cards.setStatus(card.id,'cancelled');
    const history=model.listHistory(card.id);
    if ('statusCode' in history) throw new Error('Expected history.');
    expect(history.body.versions.map(({version})=>version)).toEqual([1,5]);
    expect(history.body.versions.map(({change})=>change)).toEqual([null,{summary:'status -> cancelled',changed_fields:['lifecycle'],actor:null}]);
    const selected=model.getHistoryEntry(card.id,2);
    expect(selected).toMatchObject({statusCode:404,body:{error:'historical_version_not_found',version:2}});
    const diff=model.diffCard(card.id,{from:1,to:'current'});
    if ('statusCode' in diff) throw new Error('Expected diff.');
    expect(diff.body.to).toEqual({kind:'current',head_id:expect.any(String),version_seq:5,history_version:5});
    const mixed=model.getHistoryEntry(card.id,5);if('statusCode'in mixed)throw new Error('Expected mixed selected history.');
    expect(mixed.body.artifact.change).toEqual({summary:'status -> cancelled',changed_fields:['lifecycle'],actor:null});
    expect(JSON.stringify([history,selected,mixed,diff])).not.toMatch(/private-notification-id|private notification body|second-private-id|second private body|notification_enqueue|notification_remove|pending_notifications|notifications delivered/);
  });

  it('distinguishes dynamic and optional absence, malformed names, bootstrap corruption, and inactive cards',()=>{
    const root=mkdtempSync(join(tmpdir(),'saivage-card-api-'));roots.push(root);initProjectTree(root);const cards=new CardService(root);const card=cards.create(input('project','Target'));const model=new CardsReadModelService(root,cards,{getRuntimeState:()=>null});
    expect(model.getRecord(card.id,'unknown.md')).toEqual({statusCode:404,body:{error:'card_record_not_found',cardId:card.id,name:'unknown.md'}});
    expect(()=>model.getRecord(card.id,'UNKNOWN.md')).toThrow();
    expect(model.getRecord(card.id,'status.md')).toEqual({statusCode:404,body:{error:'card_record_not_found',cardId:card.id,name:'status.md'}});
    cards.openRecord(card.id,'status.md');
    expect(model.getRecord(card.id,'status.md')).toMatchObject({body:{card_id:card.id,record:{name:'status.md',revision:1,state:'open',draft:{content:''},effective_content_source:'draft'}}});
    cards.discardRecord(card.id,'status.md');
    expect(model.getRecord(card.id,'status.md')).toMatchObject({body:{card_id:card.id,record:{name:'status.md',revision:2,state:'empty',accepted:null,draft:null,effective_content_source:null}}});
    unlinkSync(cardRecordHeadFile(root,card.id,testRecordDefinition('brief.md','goal')));
    expect(()=>model.getRecord(card.id,'brief.md')).toThrow();
    cards.deleteSubtrees([card.id],()=>true);
    for(const read of [()=>model.getCard(card.id),()=>model.listRecords(card.id),()=>model.getRecord(card.id,'status.md')]) expect(read()).toEqual({statusCode:404,body:{error:'Card not found',cardId:card.id}});
  });

  it('does not normalize an unexpected record-reader absence',()=>{
    const card={id:'card-a',type:'goal'};
    const store={readRecordCurrent:()=>{throw new AuthoredRecordNotFoundError();}};
    const model=new CardsReadModelService('/work',store as never,{getRuntimeState:()=>null});
    expect(()=>model.getRecord('card-a','brief.md')).toThrow(AuthoredRecordNotFoundError);
  });

  it('rethrows publication uncertainty by identity before record absence classification',()=>{
    const fatal=new PublicationOutcomeUnknownError();const card={id:'card-a',type:'goal'};
    const store={readRecordCurrent:()=>{throw fatal;}};
    const model=new CardsReadModelService('/work',store as never,{getRuntimeState:()=>null});
    try{model.getRecord('card-a','status.md');throw new Error('expected publication uncertainty');}catch(error){expect(error).toBe(fatal);}
  });

  it('rethrows publication uncertainty before definition absence classification',()=>{
    const fatal=new PublicationOutcomeUnknownError();const card={id:'card-a',type:'goal'};
    const store={readRecordCurrent:()=>{throw fatal;}};
    const model=new CardsReadModelService('/work',store as never,{getRuntimeState:()=>null});
    try{model.getRecord('card-a','status.md');throw new Error('expected publication uncertainty');}catch(error){expect(error).toBe(fatal);}
  });

  it('propagates complete card-stream failures and typed not-found without availability branches', () => {
    const store = {
      getCardDetail: () => ({ kind: 'found', value: { id: 'card-a', type: 'goal' } }),
      readCardVersion: () => ({ kind: 'version-not-found', version: 2 }),
    };
    const model = new CardsReadModelService('/work', store as never, { getRuntimeState: () => null });
    expect(model.getHistoryEntry('card-a', 2)).toEqual({ statusCode: 404, body: { error: 'historical_version_not_found', resource: 'card', owner_id: 'card-a', version: 2 } });
  });
});
