import type { ProviderTurnCompletion } from '../../../src/contracts/index.js';
import {afterEach,describe,expect,it,jest} from '@jest/globals';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConversationLLMActor} from '../../../src/runtime/actors/llm-actor.js';
import {appendConversationBatch,readConversation,type ConversationFileContext} from '../../../src/persistence/conversation-file.js';
import {agentMessageSchema} from '../../../src/schemas/index.js';
import {prepareCompaction} from '../../../src/runtime/actors/compaction/compactor.js';
import {buildPreparedInvocationContext} from '../../../src/runtime/actors/context/context-blocks.js';
import {initProjectTree} from '../../helpers/canonical-project.js';
import {testApplicationFatalPort} from '../../helpers/test-application-fatal-port.js';
import {scriptedAdmissionProvider,testCompactor,unusedSummarizerProvider} from '../../helpers/llm-test-helpers.js';
import {executedNoneSettlement,syntheticToolSettlement,type ExecutedToolSettlement} from '../../../src/tools/invocation.js';
import {toolFailed,toolSucceeded} from '../../../src/contracts/tool-result.js';
import {settleToolActionOutcome} from '../../../src/contracts/index.js';

const roots:string[]=[];
afterEach(()=>{while(roots.length)rmSync(roots.pop()!,{recursive:true,force:true});});

describe('ConversationLLMActor disposal after tool-result writer entry',()=>{
  it.each(['executed','synthetic'] as const)('rejects malformed %s failure guidance before a result or continuation hook and releases the parked owner',async origin=>{
    const fixture=await toolCallFixture('demo');
    const {actor,conversations,input,outcome,observer}=fixture;
    const before=readConversation(conversations.projectRoot,input.sessionId).physicalRows;
    const guidance={text:'😀',show_once:[{start:0,end:1}]};
    const hook=jest.fn((_id:string)=>undefined);
    observer.conversationChanged.mockClear();
    const pending=origin==='executed'
      ? actor.appendToolWave([{slot:outcome.slots[0]!,settlement:{kind:'executed',execution:{...executedNoneSettlement(toolFailed('failed')).execution,guidance}}}],undefined,hook)
      : actor.publishToolWave([{slot:outcome.slots[0]!,settlement:syntheticToolSettlement('execution_failed','failed',undefined,guidance)}]);
    await expect(pending).rejects.toThrow(/show_once/);
    await expect(actor.appendToolWave([{slot:outcome.slots[0]!,settlement:executedNoneSettlement(toolSucceeded())}])).rejects.toThrow('not waiting for a tool result');
    actor.requestGracefulCancellation(new Error('Close admission after failed settlement'));
    await expect(actor.join()).resolves.toEqual({status:'joined'});
    expect(observer.conversationChanged).not.toHaveBeenCalled();
    expect(hook).not.toHaveBeenCalled();
    expect(fixture.completeTurn).toHaveBeenCalledTimes(1);
    const history=readConversation(conversations.projectRoot,input.sessionId);
    expect(history.physicalRows).toEqual(before);
    expect(history.outstandingCalls[0]?.toolCallId).toBe(outcome.slots[0]!.toolCallId);
  });
  it.each(['graceful cancellation','disposal'] as const)('honors global %s during turn-start publication before provider entry',async(boundary)=>{
    const projectRoot=mkdtempSync(join(tmpdir(),'llm-graceful-provider-cancel-'));roots.push(projectRoot);initProjectTree(projectRoot);
    const sessionId='agent:analyst:global' as const;
    const inputId='00000000-0000-4000-8000-000000000002';
    const timestamp='2026-08-11T00:00:00.000Z';
    const observer=publicationObserver();
    const conversations:ConversationFileContext={projectRoot,changes:{conversationChanged:observer.conversationChanged,agentMembershipChanged:jest.fn()}};
    appendConversationBatch(conversations,[agentMessageSchema.parse({id:'activation',session_id:sessionId,role:'system',kind:'activity',content:JSON.stringify({event:'activation_open',instructions:{kind:'unavailable',reason:'not_recorded'},agent_name:'analyst',input_id:inputId,timestamp}),context_policy:{kind:'structural',behavior:'activation_boundary'},round_id:'r-pre-00000000000000000000000000000000',message_index:0,block_index:0,timestamp})]);
    const providerCall=jest.fn(async()=>{throw new Error('Provider must not be entered after cancellation.');});
    const projectProviderExchange=jest.fn();
    const actor=new ConversationLLMActor({purpose:{kind:'global-agent'},agentId:sessionId,provider:{...scriptedAdmissionProvider(providerCall),projectProviderExchange},conversations,compactor:testCompactor,summarizerProvider:unusedSummarizerProvider,fatalPort:testApplicationFatalPort});
    const preparedCompaction=prepareCompaction({context_utilization_fraction:.8,trigger_fraction:.8,tail_fraction:.25,snap:'compact_straddler'},'system',[],8_000,2_000);
    const input={inputId,agentId:sessionId,agentName:'analyst' as const,sessionId,systemPrompt:'system',providerConversation:{sourceSessionId:sessionId,messages:[]},tools:[],compiledToolContracts:[],terminalToolNames:[],modelParams:{temperature:0},preparedCompaction,preparedContext:buildPreparedInvocationContext({instructionText:'system',terminalToolNames:[],compiledTools:[],stableBlocks:[],preparedCompaction}),capabilityRequest:{},routePass:{kind:'ordinary' as const,candidateChain:[{provider:'test',account:null,model:'test-model'}]}};
    const cancellationReason=new Error('controlled cancellation before provider entry');
    observer.arm(()=>boundary==='graceful cancellation'?actor.requestGracefulCancellation(cancellationReason):actor.dispose(cancellationReason));

    const turn=actor.turn(input,undefined,jest.fn());
    if(boundary==='graceful cancellation')await expect(turn).resolves.toEqual({type:'error',agentId:sessionId,error:'Invocation cancelled.'});
    else await expect(turn).rejects.toBe(cancellationReason);
    expect(providerCall).not.toHaveBeenCalled();
    expect(projectProviderExchange).not.toHaveBeenCalled();
    const rows=readConversation(projectRoot,sessionId).sourceRows;
    if(boundary==='graceful cancellation'){
      expect(rows.slice(-2).map((row)=>row.kind)).toEqual(['activity','model_issue']);
      expect(rows.at(-1)?.content).toBe('Invocation cancelled.');
    }else{
      expect(rows.map((row)=>row.kind)).toEqual(['activity','activity']);
    }
    await expect(actor.join()).resolves.toEqual({status:'joined'});
  });

  it('publishes a known parked tool result once and admits no continuation after graceful cancellation',async()=>{
    const fixture=await toolCallFixture('demo');
    const cancellationReason=new Error('controlled card interruption');
    const settlement=executedNoneSettlement(toolSucceeded({value:'retained'}));
    fixture.actor.requestGracefulCancellation(cancellationReason);

    await expect(fixture.actor.publishToolWave([{slot:fixture.outcome.slots[0]!,settlement:settlement}])).resolves.toMatchObject([{providerResult:{success:true,data:{value:'retained'}}}]);

    expectToolResult(fixture,settlement,'demo');
    expect(fixture.completeTurn).toHaveBeenCalledTimes(1);
    await expect(fixture.actor.turn(fixture.input,undefined,jest.fn())).rejects.toThrow('invocation admission is closed');
    await expect(fixture.actor.appendToolWave([{slot:fixture.outcome.slots[0]!,settlement:settlement}])).rejects.toThrow('not waiting for a tool result');
    await expect(fixture.actor.join()).resolves.toEqual({status:'joined'});
  });

  it('keeps the ordinary caller result, rejects its caller, and admits no continuation',async()=>{
    const fixture=await toolCallFixture('demo');
    const disposalReason=new Error('application disposed during ordinary result publication');
    const continuation=jest.fn((_continuationInputId:string)=>undefined);
    fixture.observer.arm(()=>fixture.actor.dispose(disposalReason));
    const settlement=executedNoneSettlement(toolSucceeded({value:'caller supplied'}));

    await expect(fixture.actor.appendToolWave([{slot:fixture.outcome.slots[0]!,settlement:settlement}],undefined,continuation)).rejects.toBe(disposalReason);

    fixture.observer.expectOnePublication();
    expectToolResult(fixture,settlement,'demo');
    expect(continuation).toHaveBeenCalledTimes(1);
    expect(fixture.completeTurn).toHaveBeenCalledTimes(1);
    await expect(fixture.actor.turn(fixture.input,undefined,jest.fn())).rejects.toThrow('invocation admission is closed');
    await expect(fixture.actor.continueAfterPlainText([{ role: 'user', content: 'repair' }],undefined,jest.fn())).rejects.toThrow('no open plain-text result');
    await expect(fixture.actor.appendToolWave([{slot:fixture.outcome.slots[0]!,settlement:settlement}])).rejects.toThrow('not waiting for a tool result');
    await expect(fixture.actor.join()).resolves.toEqual({status:'joined'});
  });

  it('keeps the successful restart_server result, rejects its caller, and installs no later activity',async()=>{
    const fixture=await toolCallFixture('restart_server');
    const disposalReason=new Error('application disposed during restart result publication');
    fixture.observer.arm(()=>fixture.actor.dispose(disposalReason));
    const settlement=executedNoneSettlement(toolSucceeded({accepted:true}));

    await expect(fixture.actor.publishToolWave([{slot:fixture.outcome.slots[0]!,settlement:settlement}])).rejects.toBe(disposalReason);

    fixture.observer.expectOnePublication();
    expectToolResult(fixture,settlement,'restart_server');
    expect(fixture.completeTurn).toHaveBeenCalledTimes(1);
    await expect(fixture.actor.turn(fixture.input,undefined,jest.fn())).rejects.toThrow('invocation admission is closed');
    await expect(fixture.actor.continueAfterPlainText([{ role: 'user', content: 'repair' }],undefined,jest.fn())).rejects.toThrow('no open plain-text result');
    await expect(fixture.actor.publishToolWave([{slot:fixture.outcome.slots[0]!,settlement:settlement}])).rejects.toThrow('not waiting for a tool result');
    await expect(fixture.actor.join()).resolves.toEqual({status:'joined'});
  });
});

async function toolCallFixture(toolName:string){
  const projectRoot=mkdtempSync(join(tmpdir(),'llm-disposal-settlement-'));roots.push(projectRoot);initProjectTree(projectRoot);
  const sessionId='agent:analyst:global' as const;
  const inputId='00000000-0000-4000-8000-000000000001';
  const timestamp='2026-08-11T00:00:00.000Z';
  const observer=publicationObserver();
  const conversations:ConversationFileContext={projectRoot,changes:{conversationChanged:observer.conversationChanged,agentMembershipChanged:jest.fn()}};
  appendConversationBatch(conversations,[agentMessageSchema.parse({id:'activation',session_id:sessionId,role:'system',kind:'activity',content:JSON.stringify({event:'activation_open',instructions:{kind:'unavailable',reason:'not_recorded'},agent_name:'analyst',input_id:inputId,timestamp}),context_policy:{kind:'structural',behavior:'activation_boundary'},round_id:'r-pre-00000000000000000000000000000000',message_index:0,block_index:0,timestamp})]);
  const completeTurn=jest.fn(async()=>({result:{kind:'tool_calls' as const,tool_calls:[{id:'call-1',type:'function' as const,function:{name:toolName,arguments:'{}'}}]},chatFinishControl: 'absent', provider_exchanges:[]} satisfies ProviderTurnCompletion));
  const actor=new ConversationLLMActor({purpose:{kind:'global-agent'},agentId:sessionId,provider:scriptedAdmissionProvider(completeTurn),conversations,compactor:testCompactor,summarizerProvider:unusedSummarizerProvider,fatalPort:testApplicationFatalPort});
  const preparedCompaction=prepareCompaction({context_utilization_fraction:.8,trigger_fraction:.8,tail_fraction:.25,snap:'compact_straddler'},'system',[],8_000,2_000);
  const input={inputId,agentId:sessionId,agentName:'analyst' as const,sessionId,systemPrompt:'system',providerConversation:{sourceSessionId:sessionId,messages:[]},tools:[],compiledToolContracts:[],terminalToolNames:[],modelParams:{temperature:0},preparedCompaction,preparedContext:buildPreparedInvocationContext({instructionText:'system',terminalToolNames:[],compiledTools:[],stableBlocks:[],preparedCompaction}),capabilityRequest:{},routePass:{kind:'ordinary' as const,candidateChain:[{provider:'test',account:null,model:'test-model'}]}};
  const outcome=await actor.turn(input,undefined,jest.fn());
  if(outcome.type!=='tool_turn')throw new Error('Fixture provider did not produce a tool call.');
  return{actor,completeTurn,conversations,input,outcome,observer};
}

function publicationObserver(){
  let armed:(()=>void)|null=null;
  let fired=0;
  return{
    conversationChanged:jest.fn(()=>{if(!armed)return;const effect=armed;armed=null;fired+=1;effect();}),
    arm(effect:()=>void){if(armed)throw new Error('Publication observer is already armed.');armed=effect;},
    expectOnePublication(){expect(fired).toBe(1);expect(armed).toBeNull();},
  };
}

function expectToolResult(fixture:Awaited<ReturnType<typeof toolCallFixture>>,settlement:ExecutedToolSettlement,toolName:string):void{
  const rows=readConversation(fixture.conversations.projectRoot,fixture.input.sessionId).sourceRows;
  const results=rows.filter(row=>row.kind==='tool_result');
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({id:`${fixture.input.inputId}:tool-result:${fixture.outcome.slots[0]!.toolCallId}`,session_id:fixture.input.sessionId,role:'tool',kind:'tool_result',tool:toolName,tool_call_id:fixture.outcome.slots[0]!.toolCallId,content:settleToolActionOutcome(settlement.execution.providerOutcome).settledResultBytes});
  expect(rows.at(-1)).toBe(results[0]);
  expect(rows.some(row=>row.content.includes('confirmation_required'))).toBe(false);
  expect(rows.some(row=>row.content.includes('Cancelled:'))).toBe(false);
}
