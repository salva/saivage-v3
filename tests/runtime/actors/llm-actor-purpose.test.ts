import {afterEach,describe,expect,it,jest} from '@jest/globals';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConversationLLMActor,type LlmTerminalHandoff} from '../../../src/runtime/actors/llm-actor.js';
import { ProviderTurnFailure, type ProviderTurnCompletion } from '../../../src/contracts/index.js';
import {LlmRequestError} from '../../../src/contracts/llm-failure.js';
import {prepareCompaction} from '../../../src/runtime/actors/compaction/compactor.js';
import {buildPreparedInvocationContext} from '../../../src/runtime/actors/context/context-blocks.js';
import {initProjectTree} from '../../helpers/canonical-project.js';
import type {LlmInvocationInput} from '../../../src/runtime/actors/llm-invocation.js';
import {appendConversationBatch,readConversation,readCurrentConversationSegment,type ConversationFileContext} from '../../../src/persistence/conversation-file.js';
import {agentMessageSchema,CONTENT_POLICY_RETRY_TEXT,parseCanonicalContentPolicyRefusal,type ConversationSessionId} from '../../../src/schemas/index.js';
import type {ProviderExchangeAttempt} from '../../../src/contracts/provider-exchange.js';
import {testApplicationFatalPort} from '../../helpers/test-application-fatal-port.js';
import {scriptedAdmissionProvider,testCompactor,unusedSummarizerProvider} from '../../helpers/llm-test-helpers.js';
import {RuntimeGate} from '../../../src/runtime/runtime-gate.js';
import {executedNoneSettlement} from '../../../src/tools/invocation.js';
import {toolFailed} from '../../../src/contracts/tool-result.js';
import {cardConversationVersionFile} from '../../../src/persistence/layout.js';
import {PublicationOutcomeUnknownError} from '../../../src/contracts/publication-outcome.js';

const provider=scriptedAdmissionProvider(async()=>({result:{kind:'message' as const,content:'unused'},provider_exchanges:[],chatFinishControl:'absent'}));
const common={provider,conversations:{projectRoot:'/unused'},compactor:testCompactor,summarizerProvider:unusedSummarizerProvider,fatalPort:testApplicationFatalPort};
const roots:string[]=[];afterEach(()=>{while(roots.length)rmSync(roots.pop()!,{recursive:true,force:true});});

function constructorTypeFixtures(): void {
  // @ts-expect-error Autonomous card actors require the shared runtime gate.
  new ConversationLLMActor({...common,agentId:'agent:planner:card-a',purpose:{kind:'autonomous-card',cardId:'card-a'}});
  // @ts-expect-error Analyst actors own their independent gate and prohibit a caller gate.
  new ConversationLLMActor({...common,agentId:'agent:analyst:global',purpose:{kind:'global-agent'},gate:new RuntimeGate()});
}

describe('ConversationLLMActor purpose authority',()=>{
  it('accepts only exact card-purpose/card-session ownership',()=>{
    expect(()=>new ConversationLLMActor({...common,agentId:'agent:planner:card-a',purpose:{kind:'autonomous-card',cardId:'card-a'},gate:new RuntimeGate()})).not.toThrow();
    expect(()=>new ConversationLLMActor({...common,agentId:'agent:planner:global',purpose:{kind:'autonomous-card',cardId:'card-a'},gate:new RuntimeGate()})).toThrow(/does not match session/);
    expect(()=>new ConversationLLMActor({...common,agentId:'agent:planner:card-b',purpose:{kind:'autonomous-card',cardId:'card-a'},gate:new RuntimeGate()})).toThrow(/does not match session/);
  });

  it('accepts Analyst purpose only for a global session',()=>{
    expect(()=>new ConversationLLMActor({...common,agentId:'agent:analyst:global',purpose:{kind:'global-agent'}})).not.toThrow();
    expect(()=>new ConversationLLMActor({...common,agentId:'agent:analyst:card-a',purpose:{kind:'global-agent'}})).toThrow(/requires a global session/);
  });

  it('abandons a retained plain-text turn and returns to idle',async()=>{
    const {projectRoot,input}=cardFixture();
    const completeTurn=jest.fn(async():Promise<ProviderTurnCompletion>=>({result:{kind:'message' as const,content:'plain text'},provider_exchanges:[],chatFinishControl:'absent' as const}));
    const actor=cardActor(projectRoot,scriptedAdmissionProvider(completeTurn));

    await expect(actor.turn(input,undefined,jest.fn())).resolves.toMatchObject({type:'result',result:{content:'plain text'}});
    expect(()=>actor.abandonParkedTurn()).not.toThrow();
    await expect(actor.turn({...input,inputId:'00000000-0000-4000-8000-000000000002'},undefined,jest.fn())).resolves.toMatchObject({type:'result',result:{content:'plain text'}});
    expect(completeTurn).toHaveBeenCalledTimes(2);
    expect(readConversation(projectRoot,input.sessionId).sourceRows.filter(row=>row.role==='assistant'&&row.kind==='text')).toHaveLength(2);
  });

  it('publishes one tool-result/correction batch with original call identity before continuation callbacks',async()=>{
    const {projectRoot,input}=cardFixture();
    const completeTurn=jest.fn(async():Promise<ProviderTurnCompletion>=>completeTurn.mock.calls.length===1
      ? {result:{kind:'tool_calls' as const,tool_calls:[{id:'call-1',type:'function' as const,function:{name:'demo',arguments:'{}'}}]},provider_exchanges:[],chatFinishControl:'absent' as const}
      : {result:{kind:'message' as const,content:'accepted'},provider_exchanges:[],chatFinishControl:'absent' as const});
    const effects:string[]=[];
    let armed=false;
    const conversations:ConversationFileContext={projectRoot,changes:{conversationChanged:()=>{if(armed){armed=false;effects.push('batch-published');}},agentMembershipChanged:()=>undefined}};
    const actor=new ConversationLLMActor({...common,provider:scriptedAdmissionProvider(completeTurn),conversations,agentId:'agent:planner:project',purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate()});
    const outcome=await actor.turn(input,undefined,jest.fn());
    if(outcome.type!=='tool_turn')throw new Error('Expected tool call.');
    armed=true;

    await actor.appendToolWave([{slot:outcome.slots[0]!,settlement:executedNoneSettlement(toolFailed('rejected'))}],undefined,()=>({
      messages:[
        {role:'user',content:'configured correction',protection:{compactable:false,compaction_key:'${POLICY_KEY}'}},
        {role:'user',content:'runtime diagnostic'},
      ],
      afterAppend:()=>{effects.push('after-append');},
    }));

    expect(effects.slice(0,2)).toEqual(['batch-published','after-append']);
    const segment=readCurrentConversationSegment(projectRoot,input.sessionId)!;
    const envelopes=readFileSync(cardConversationVersionFile(projectRoot,'project','planner',segment.entry.filename),'utf8').trimEnd().split('\n').map((line)=>JSON.parse(line) as {rows:Array<{id:string;kind:string;content:string;context_policy:{kind:string;compactable?:boolean;compaction_key?:string}}>});
    const envelope=envelopes.find(({rows})=>rows.some(({id})=>id===`${input.inputId}:tool-result:call-1`));
    expect(envelope?.rows).toMatchObject([
      {id:`${input.inputId}:tool-result:call-1`,kind:'tool_result'},
      {kind:'text',content:'configured correction',context_policy:{kind:'content',compactable:false,compaction_key:'${POLICY_KEY}'}},
      {kind:'text',content:'runtime diagnostic',context_policy:{kind:'content',compactable:true}},
    ]);
    expect(envelope?.rows).toHaveLength(3);
  });

  it('publishes protected model repair, diagnostics, and ordinary continuation context in one batch',async()=>{
    const {projectRoot,input}=cardFixture();
    const completeTurn=jest.fn(async():Promise<ProviderTurnCompletion>=>({result:{kind:'message' as const,content:completeTurn.mock.calls.length===1?'plain':'accepted'},provider_exchanges:[],chatFinishControl:'absent' as const}));
    const effects:string[]=[];
    let armed=false;
    const conversations:ConversationFileContext={projectRoot,changes:{conversationChanged:()=>{if(armed){armed=false;effects.push('batch-published');}},agentMembershipChanged:()=>undefined}};
    const actor=new ConversationLLMActor({...common,provider:scriptedAdmissionProvider(completeTurn),conversations,agentId:'agent:planner:project',purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate()});
    await actor.turn(input,undefined,jest.fn());
    armed=true;

    await actor.continueAfterPlainText([
      {role:'user',content:'configured correction',protection:{compactable:false,compaction_key:'${POLICY_KEY}'}},
      {role:'user',content:'runtime diagnostic'},
    ],undefined,jest.fn(),()=>({messages:[{role:'user',content:'ordinary notification'}],afterAppend:()=>{effects.push('after-append');}}));

    expect(effects.slice(0,2)).toEqual(['batch-published','after-append']);
    const segment=readCurrentConversationSegment(projectRoot,input.sessionId)!;
    const envelopes=readFileSync(cardConversationVersionFile(projectRoot,'project','planner',segment.entry.filename),'utf8').trimEnd().split('\n').map((line)=>JSON.parse(line) as {rows:Array<{id:string;kind:string;content:string;context_policy:{kind:string;compactable?:boolean;compaction_key?:string}}>});
    const envelope=envelopes.find(({rows})=>rows.some(({kind})=>kind==='model_repair'));
    expect(envelope?.rows).toMatchObject([
      {kind:'model_repair',content:'configured correction',context_policy:{kind:'content',compactable:false,compaction_key:'${POLICY_KEY}'}},
      {kind:'text',content:'runtime diagnostic',context_policy:{kind:'content',compactable:true}},
      {kind:'text',content:'ordinary notification',context_policy:{kind:'content',compactable:true}},
    ]);
    expect(envelope?.rows).toHaveLength(3);
  });

  it('delivers plain-repair batch uncertainty with its cause before callbacks or continuation',async()=>{
    const {projectRoot,input}=cardFixture();
    const completeTurn=jest.fn(async():Promise<ProviderTurnCompletion>=>({result:{kind:'message' as const,content:'plain'},provider_exchanges:[],chatFinishControl:'absent' as const}));
    const cause=new Error('uncertain append cause');
    const publication=new PublicationOutcomeUnknownError(cause);
    const delivered=new Error('fatal delivery');
    let armed=false;
    const afterAppend=jest.fn();
    const conversations:ConversationFileContext={projectRoot,changes:{conversationChanged:()=>{if(armed)throw publication;},agentMembershipChanged:()=>undefined}};
    const actor=new ConversationLLMActor({...common,provider:scriptedAdmissionProvider(completeTurn),conversations,fatalPort:{publicationOutcomeUnknown(error):never{expect(error).toBe(publication);expect(error.cause).toBe(cause);throw delivered;}},agentId:'agent:planner:project',purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate()});
    await actor.turn(input,undefined,jest.fn());
    armed=true;

    expect(()=>actor.continueAfterPlainText([
      {role:'user',content:'configured correction',protection:{compactable:false}},
      {role:'user',content:'runtime diagnostic'},
    ],undefined,jest.fn(),()=>({messages:[{role:'user',content:'ordinary notification'}],afterAppend}))).toThrow(delivered);

    expect(afterAppend).not.toHaveBeenCalled();
    expect(completeTurn).toHaveBeenCalledTimes(1);
  });

  it('delivers notification removal uncertainty after append to fatal ownership without continuation or follow-up',async()=>{
    const {projectRoot,input}=cardFixture();
    const completeTurn=jest.fn(async():Promise<ProviderTurnCompletion>=>({result:{kind:'message' as const,content:'plain'},provider_exchanges:[],chatFinishControl:'absent' as const}));
    const publication=new PublicationOutcomeUnknownError(new Error('uncertain notification removal'));
    const delivered=new Error('fatal delivery');
    const effects:string[]=[];
    let armed=false;
    const removeNotifications=jest.fn((ids:readonly string[])=>{
      expect(ids).toEqual(['00000000-0000-4000-8000-000000000002']);
      effects.push('remove');
      throw publication;
    });
    const conversations:ConversationFileContext={projectRoot,changes:{conversationChanged:()=>{if(armed)effects.push('append');},agentMembershipChanged:()=>undefined}};
    const actor=new ConversationLLMActor({...common,provider:scriptedAdmissionProvider(completeTurn),conversations,fatalPort:{publicationOutcomeUnknown(error):never{expect(error).toBe(publication);effects.push('fatal');throw delivered;}},agentId:'agent:planner:project',purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate()});
    await actor.turn(input,undefined,jest.fn());
    armed=true;

    expect(()=>actor.continueAfterPlainText([
      {role:'user',content:'configured correction',protection:{compactable:false}},
    ],undefined,jest.fn(),()=>({
      messages:[{role:'user',content:'ordinary notification'}],
      afterAppend:()=>{removeNotifications(['00000000-0000-4000-8000-000000000002']);effects.push('after-removal');},
    }))).toThrow(delivered);

    expect(effects).toEqual(['append','remove','fatal']);
    expect(removeNotifications).toHaveBeenCalledTimes(1);
    expect(completeTurn).toHaveBeenCalledTimes(1);
  });

  it('leaves Analyst content refusal terminal with one ordinary provider call',async()=>{
    const projectRoot=mkdtempSync(join(tmpdir(),'analyst-purpose-'));roots.push(projectRoot);initProjectTree(projectRoot);
    const timestamp='2026-07-26T00:00:00.000Z';appendConversationBatch({projectRoot},[agentMessageSchema.parse({id:'activation',session_id:'agent:analyst:global',role:'system',kind:'activity',content:JSON.stringify({event:'activation_open',instructions:{kind:'unavailable',reason:'not_recorded'},agent_name:'analyst',input_id:'00000000-0000-4000-8000-000000000001',timestamp}),context_policy:{kind:'structural',behavior:'activation_boundary'},round_id:'r-pre-00000000000000000000000000000000',message_index:0,block_index:0,timestamp})]);
    const completeTurn=jest.fn(async(input:LlmInvocationInput)=>{expect(input.routePass.kind).toBe('ordinary');throw refusal(input.inputId,'raw');});
    const projectProviderExchange=jest.fn();
    const actor=new ConversationLLMActor({...common,provider:{...scriptedAdmissionProvider(completeTurn),projectProviderExchange},conversations:{projectRoot},agentId:'agent:analyst:global',purpose:{kind:'global-agent'}});
    const input=preparedInput('agent:analyst:global' as const,'analyst' as const,'agent:analyst:global' as const,'00000000-0000-4000-8000-000000000001');
    await expect(actor.turn(input,undefined,()=>undefined)).resolves.toMatchObject({type:'error',error:'refused'});
    const issue=readConversation(projectRoot,input.sessionId).sourceRows.find(row=>row.kind==='model_issue')!;
    expect(projectProviderExchange).toHaveBeenCalledWith(input.sessionId,'primary',input.inputId,attempt(input.inputId,'error',0),{assistantOutputIds:[],terminalConversationOutputId:issue.id});
    expect(completeTurn).toHaveBeenCalledTimes(1);
  });

  it('retries an autonomous card once after publishing its first refusal',async()=>{
    const {projectRoot,input}=cardFixture();
    const projectProviderExchange=jest.fn();
    const completeTurn=jest.fn(async(value:LlmInvocationInput, _signal:AbortSignal, _publish:unknown, index:number):Promise<ProviderTurnCompletion>=>{
      if(completeTurn.mock.calls.length===1)throw refusal(input.inputId,'first-raw');
      expect(value.routePass).toEqual({kind:'pinned-content-policy-retry',candidate:CANDIDATE});
      expect(value.providerConversation.messages.at(-1)).toMatchObject({kind:'synthetic_context',origin:'retry_notice',role:'user',content:CONTENT_POLICY_RETRY_TEXT});
      return {result:{kind:'message' as const,content:'safe answer'},provider_exchanges:[attempt(input.inputId,'ok',index)],chatFinishControl:'absent' as const};
    });
    const actor=cardActor(projectRoot,{...scriptedAdmissionProvider(completeTurn),projectProviderExchange});
    const handoff=jest.fn<LlmTerminalHandoff>();
    await expect(actor.turn(input,undefined,handoff)).resolves.toMatchObject({type:'result',result:{content:'safe answer'}});
    expect(completeTurn).toHaveBeenCalledTimes(2);
    expect(projectProviderExchange.mock.calls.map(call=>call[3])).toMatchObject([{attempt_index:0,status:'error'},{attempt_index:1,status:'ok'}]);
    expect(handoff.mock.calls[0]![0].input.routePass).toEqual({kind:'pinned-content-policy-retry',candidate:CANDIDATE});
    expect(handoff.mock.calls[0]![0].input.providerConversation.messages.at(-1)).toMatchObject({kind:'synthetic_context',origin:'retry_notice'});
    expect(readConversation(projectRoot,input.sessionId).sourceRows.filter(row=>row.kind==='content_policy_retry')).toHaveLength(1);
    expect(readConversation(projectRoot,input.sessionId).sourceRows.filter(row=>row.kind==='content_policy_refusal')).toHaveLength(0);
  });

  it('publishes before the notice, then links only the second refusal after the marker and hands off BLOCKED',async()=>{
    const {projectRoot,input}=cardFixture();
    const effects:string[]=[];
    const projectProviderExchange=jest.fn((_session:ConversationSessionId,_purpose:'primary',_source:string,row:ProviderExchangeAttempt,context:unknown)=>{
      const rows=readConversation(projectRoot,input.sessionId).sourceRows;
      const marker=rows.find(entry=>entry.kind==='content_policy_refusal');
      expect(rows.filter(entry=>entry.kind==='content_policy_retry')).toHaveLength(effects.length);
      expect(row).toMatchObject({attempt_index:effects.length,status:'error'});
      expect(context).toEqual({assistantOutputIds:[],terminalConversationOutputId:marker?.id ?? null});
      effects.push(marker ? 'linked' : 'unlinked');
    });
    const completeTurn=jest.fn(async(value:LlmInvocationInput,_signal:AbortSignal,_publish:unknown,index:number)=>{if(completeTurn.mock.calls.length===1)throw refusal(input.inputId,'first-raw',index);expect(value.routePass.kind).toBe('pinned-content-policy-retry');throw refusal(input.inputId,'second-raw',index);});
    const actor=cardActor(projectRoot,{...scriptedAdmissionProvider(completeTurn),projectProviderExchange});
    const handoff=jest.fn<LlmTerminalHandoff>(()=>{effects.push('handoff');});
    const outcome=await actor.turn(input,undefined,handoff);
    expect(outcome).toMatchObject({type:'blocked',result:{kind:'content-policy-refusal',session_id:input.sessionId,marker_id:expect.any(String)}});
    expect(completeTurn).toHaveBeenCalledTimes(2);
    const rows=readConversation(projectRoot,input.sessionId).sourceRows;
    expect(rows.filter(row=>row.kind==='content_policy_retry')).toHaveLength(1);
    const marker=rows.filter(row=>row.kind==='content_policy_refusal')[0]!;
    expect(parseCanonicalContentPolicyRefusal(marker.content)).toEqual({version:3,type:'content_policy_refusal',source_input_id:input.inputId,candidate:CANDIDATE,provider_response:'second-raw'});
    expect(marker.content).not.toContain('first-raw');
    expect(effects).toEqual(['unlinked','linked','handoff']);
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({outcome:expect.objectContaining({type:'blocked'})}));
    expect(handoff.mock.calls[0]![0].input.routePass).toEqual({kind:'pinned-content-policy-retry',candidate:CANDIDATE});
    expect(handoff.mock.calls[0]![0].input.providerConversation.messages.at(-1)).toMatchObject({kind:'synthetic_context',origin:'retry_notice'});
  });
});

const CANDIDATE={provider:'test',account:null,model:'test-model'} as const;
function attempt(source_input_id:string,status:'ok'|'error',attempt_index:number):ProviderExchangeAttempt{return status==='ok'?{contract_id:'test.v1',contract_name:'test',transport:'generic',provider:'test',model:'test-model',source_input_id,attempt_index,request_params:{endpoint:'https://example.invalid',method:'POST',stream:false,offered_tools_count:0,temperature:0,max_tokens:10},started_at:'2026-07-26T00:00:00.000Z',completed_at:'2026-07-26T00:00:01.000Z',status:'ok',terminal_tool_fired:null}:{contract_id:'test.v1',contract_name:'test',transport:'generic',provider:'test',model:'test-model',source_input_id,attempt_index,request_params:{endpoint:'https://example.invalid',method:'POST',stream:false,offered_tools_count:0,temperature:0,max_tokens:10},started_at:'2026-07-26T00:00:00.000Z',completed_at:'2026-07-26T00:00:01.000Z',status:'error',terminal_tool_fired:null,error:{name:'LlmRequestError',message:'refused'}};}
function refusal(inputId:string,raw:string,index=0){return new ProviderTurnFailure({failure_phase:'provider_attempt',provider_exchanges:[attempt(inputId,'error',index)],candidate:CANDIDATE,originalFailure:new LlmRequestError({kind:'content_policy',provider:'test',message:'refused',providerResponse:raw})});}
function cardFixture(){const projectRoot=mkdtempSync(join(tmpdir(),'card-purpose-'));roots.push(projectRoot);initProjectTree(projectRoot);const timestamp='2026-07-26T00:00:00.000Z';const inputId='00000000-0000-4000-8000-000000000001';appendConversationBatch({projectRoot},[agentMessageSchema.parse({id:'activation',session_id:'agent:planner:project',role:'system',kind:'activity',content:JSON.stringify({event:'activation_open',instructions:{kind:'unavailable',reason:'not_recorded'},agent_name:'planner',card_id:'project',input_id:inputId,timestamp}),context_policy:{kind:'structural',behavior:'activation_boundary'},round_id:'r-pre-00000000000000000000000000000000',message_index:0,block_index:0,timestamp})]);const input=preparedInput('agent:planner:project','planner','agent:planner:project',inputId);return{projectRoot,input};}
function preparedInput(agentId:string,agentName:'planner'|'analyst',sessionId:ConversationSessionId,inputId:string){const preparedCompaction=prepareCompaction({context_utilization_fraction:.8,trigger_fraction:.8,tail_fraction:.25,snap:'compact_straddler'},'system',[],8_000,2_000);return{inputId,agentId,agentName,sessionId,systemPrompt:'system',providerConversation:{sourceSessionId:sessionId,messages:[]},tools:[],compiledToolContracts:[],terminalToolNames:[],modelParams:{temperature:0},preparedCompaction,preparedContext:buildPreparedInvocationContext({instructionText:'system',terminalToolNames:[],compiledTools:[],stableBlocks:[],preparedCompaction}),capabilityRequest:{},routePass:{kind:'ordinary' as const,candidateChain:[CANDIDATE]}};}
function cardActor(projectRoot:string,provider:ConstructorParameters<typeof ConversationLLMActor>[0]['provider']){return new ConversationLLMActor({...common,provider,conversations:{projectRoot},agentId:'agent:planner:project',purpose:{kind:'autonomous-card',cardId:'project'},gate:new RuntimeGate()});}
