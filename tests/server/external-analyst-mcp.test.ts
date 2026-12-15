import { expectWorkspaceOffer } from '../helpers/workspace-offers.js';
import { afterEach, expect, it, jest } from '@jest/globals';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createServer, request as httpRequest } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { queryObservedCollectionsInputSchema } from '../../src/contracts/index.js';
import { startApp, type App } from '../../src/boot/app.js';
import { AnalystDisabledError } from '../../src/runtime/runtime-api.js';
import { EventQueryService } from '../../src/application/event-query-service.js';
import { surfaceToolDefinitions, syntheticToolSettlement } from '../../src/tools/tool-api.js';
import { executedToolOutcome } from '../../src/tools/invocation.js';
import { toolSucceeded } from '../../src/contracts/tool-result.js';
import { canonicalJson, joinRenderedText } from '../../src/schemas/index.js';
import { appendConversationBatch, readConversation } from '../../src/persistence/conversation-file.js';
import { buildGlobalAgentIngressRows } from '../../src/runtime/actors/conversation-session.js';
import { currentConversationSegmentPath } from '../helpers/current-conversation-segment-path.js';
import { cardHeadFile, cardHistoryFile, cardHistoryRoot, globalAgentConversationVersionIndexFile } from '../../src/persistence/layout.js';
import { cardTombstoneArtifactSchema } from '../../src/persistence/canonical-card-artifacts.js';
import { listControlActions } from '../../src/persistence/control-action-audit.js';
import { productionTestConfig, writeProductionConfig, initializeProject, listen, closeServer, appOrigin, waitFor, readJsonRequest, sendFinalMessage, sendToolCall } from '../helpers/production-composition-e2e.js';
import { runtimeFailure, workflowResult } from '../helpers/workflow-result.js';
import type { CardService } from '../../src/cards/card-service.js';
import type { CollectionPosition } from '../../src/tools/response-packer.js';

const apps:App[]=[]; const roots:string[]=[]; const clients:Client[]=[];
afterEach(async()=>{for(const client of clients.splice(0))await client.close();for(const app of apps.splice(0))await app.stop();for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true});});

async function fixture(mode:'external'|'both'='external',providerPort=1, customize?: Parameters<typeof productionTestConfig>[1],mainHost='127.0.0.1',analystMcpHost?:string,analystMcpPort?:number,selectedTools?:readonly string[] | 'all') {
  const root=mkdtempSync(join(tmpdir(),'external-mcp-'));roots.push(root);
  let port=analystMcpPort;
  if(port===undefined) {
    const reservation=createServer();port=await listen(reservation);await closeServer(reservation);
  }
  const config=productionTestConfig(providerPort,config=>{
    if(mode==='external') {
      config.models.routes[config.agents[config.analyst_agent]!.model_route]!.candidates=['unavailable-analyst-model'];
      config.agents[config.analyst_agent]!.capabilities.grants.push({tools:['view_image'],resources:[{kind:'workspace'}]},{tools:['mcp_catalog_refresh']});
    }
    customize?.(config);
  });
  writeProductionConfig(root,config);initializeProject(root);
  const index=globalAgentConversationVersionIndexFile(root,config.analyst_agent);
  const before=readFileSync(index);
  const selection = selectedTools === 'all'
    ? config.agents[config.analyst_agent]!.capabilities.grants.flatMap(grant => grant.tools) : selectedTools;
  const app=await startApp({projectRoot:root,createRuntime:false,analystMode:mode,analystMcpHost,analystMcpPort:String(port),
    analystMcpPrincipal:'test-operator',analystMcpTools:selection?.join(',') ?? ('read,get_card,get_tree,get_status,write,webfetch,queue_notification,start_project,pause_runtime,resume_runtime,stop_project,restart_server,run_command,wait_process,kill_process,mcp_tools,mcp_tool_call,list_observed_collections,query_observed_collections'+(mode==='external'?',view_image,mcp_catalog_refresh':'')),
    env:{NODE_ENV:'test',LOG_LEVEL:'silent',SAIVAGE_HOST:mainHost,SAIVAGE_PORT:'0',SAIVAGE_API_TOKEN:'rest-synthetic-secret',SAIVAGE_ANALYST_MCP_TOKEN:'mcp-synthetic-secret'}});
  apps.push(app);
  const endpoint=app.server.analystMcpEndpoint!;
  const client=new Client({name:'synthetic-client',version:'1'});
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(endpoint),{requestInit:{headers:{authorization:'Bearer mcp-synthetic-secret'}}}));
  return {root,app,client,endpoint,index,before};
}

function settleCard(cards: CardService, id: string, status: 'blocked' | 'failed'): void {
  cards.setStatus(id, 'running');
  cards.commitActivationOutcome(id, status === 'blocked'
    ? { status, summary: 'Fixture blocked', result: workflowResult('BLOCKED', 'Fixture blocked') }
    : { status, summary: 'Fixture failed', result: runtimeFailure('Fixture failed') },
  '2026-08-15T00:00:00.000Z');
}

async function reserveAddress(host:string) {
  const server=createServer();
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,host,()=>resolve());});
  const address=server.address();
  if(!address || typeof address==='string')throw new Error('Expected TCP address');
  return {server,port:address.port};
}

it.each(['external','both'] as const)('serves a real SDK at an explicitly selected nonloopback IPv4 and independent MCP port in %s mode',async mode=>{
  const host=Object.values(networkInterfaces()).flat().find(address=>address?.family==='IPv4' && !address.internal)?.address;
  if(!host)throw new Error('Unmet integration prerequisite: non-internal local IPv4 address');
  const reserved=await reserveAddress(host);
  const port=reserved.port;
  await closeServer(reserved.server);
  expect(port).not.toBe(80);expect(port).not.toBe(8080);
  const f=await fixture(mode,1,undefined,host,host,port);
  const url=new URL(f.endpoint);
  expect(url.origin).toBe(`http://${host}:${port}`);
  expect(f.app.boundListener.host).toBe(host);
  expect(f.app.boundListener.port).not.toBe(port);
  expect((await f.client.listTools()).tools.map(tool=>tool.name)).toContain('get_status');
  expect((await f.client.listResources()).resources.map(resource=>resource.uri)).toContain('saivage://analyst/context');
  const context=await f.client.readResource({uri:'saivage://analyst/context'});
  expect(context.contents).toStrictEqual([{
    uri: 'saivage://analyst/context',
    mimeType: 'application/json',
    text: JSON.stringify({
      mode,
      principal: 'test-operator',
      project_identity_digest: url.pathname.split('/').at(-1),
      card_types: ['project', 'goal', 'architecture', 'code', 'test', 'doc', 'data', 'research', 'ops'],
      runtime: {
        status: 'stopped',
        currentCardId: null,
        pid: process.pid,
        startedAt: f.app.server.runtimeApplication.runtimeApi.getStatus().startedAt,
      },
    }),
  }]);
  expect(await f.client.callTool({name:'get_status',arguments:{}})).toMatchObject({
    isError: false,
    structuredContent: { result: { data: {
      runtime: { status: 'stopped' }, runtimeSummary: { status: 'stopped', currentCardId: null },
      runningProcesses: 0, statusCounts: expect.any(Object), counts: { total: 1 },
    } } },
  });
  const operations=f.app.server.runtimeApplication.externalAnalystOperations!;
  const invoke=jest.spyOn(operations,'invoke');
  try {
    const request=async(headers:Record<string,string>={},endpoint=f.endpoint)=>{
      const response=await fetch(endpoint,{method:'POST',headers:{authorization:'Bearer mcp-synthetic-secret','content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25',...headers},body:JSON.stringify({jsonrpc:'2.0',id:10,method:'tools/call',params:{name:'get_status',arguments:{}}})});
      await response.text();return response.status;
    };
    for(const authorization of ['', 'Bearer wrong-synthetic', 'Bearer rest-synthetic-secret'])
      expect(await request({authorization})).toBe(401);
    const missing=await fetch(f.endpoint,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    await missing.text();expect(missing.status).toBe(401);
    expect(await request({authorization:'',host:'wrong.example',origin:'null','mcp-protocol-version':'wrong'})).toBe(401);
    for(const origin of [url.origin,'null','http://example.test'])expect(await request({origin})).toBe(403);
    for(const hostHeader of [`127.0.0.1:${port}`,`${host}:${port===65535?port-1:port+1}`,host]) {
      const status=await new Promise<number>((resolve,reject)=>{
        const request=httpRequest(f.endpoint,{method:'POST',headers:{host:hostHeader,authorization:'Bearer mcp-synthetic-secret','content-type':'application/json'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode!));});
        request.on('error',reject);request.end('{}');
      });
      expect(status).toBe(403);
    }
    expect(await request({'mcp-protocol-version':'2024-11-05'})).toBe(400);
    expect(await request({},f.endpoint.replace(/[^/]+$/u,'wrong-digest'))).toBe(404);
    expect(invoke).not.toHaveBeenCalled();
    const denied=await fetch(`http://${host}:${f.app.boundListener.port}/api/state`,{headers:{authorization:'Bearer mcp-synthetic-secret'}});
    await denied.text();expect(denied.status).toBe(401);
  } finally {invoke.mockRestore();}
},60_000);

it('returns complete executed and synthetic guidance through the SDK without visibility policy', async () => {
  const f = await fixture();
  const guidance = joinRenderedText([{ text: 'safe', show_once: true }, { text: 'safe', show_once: true }]);
  const invoke = jest.spyOn(f.app.server.runtimeApplication.externalAnalystOperations!, 'invoke');
  try {
    invoke.mockResolvedValueOnce({ kind: 'executed', execution: { ...executedToolOutcome('none', toolSucceeded()), guidance } })
      .mockResolvedValueOnce(syntheticToolSettlement('execution_failed', 'failed', undefined, guidance))
      .mockResolvedValueOnce(syntheticToolSettlement('rejected_before_execution', 'invalid', undefined, guidance));
    for (const result of [{ success: true, guidance: 'safesafe' }, { success: false, error: 'failed', guidance: 'safesafe' }]) {
      const reply = await f.client.callTool({ name: 'get_status', arguments: {} });
      expect(reply.structuredContent).toEqual({ result });
      expect(reply.content).toEqual([{ type: 'text', text: canonicalJson(result) }]);
      expect(reply.isError).toBe(!result.success);
    }
    await expect(f.client.callTool({ name: 'get_status', arguments: {} })).rejects.toMatchObject({ code: ErrorCode.InvalidParams });
  } finally { invoke.mockRestore(); }
});

it('serves native IPv6 over real TCP with bracketed URL authority and exact Host',async()=>{
  let reserved:Awaited<ReturnType<typeof reserveAddress>>;
  try {reserved=await reserveAddress('::1');}
  catch(error) {throw new Error('Unmet integration prerequisite: native IPv6 ::1 binding',{cause:error});}
  await closeServer(reserved.server);
  const f=await fixture('external',1,undefined,'127.0.0.1','::1',reserved.port);
  expect(new URL(f.endpoint).host).toBe(`[::1]:${reserved.port}`);
  expect((await f.client.listTools()).tools.map(tool=>tool.name)).toContain('get_status');
  expect(await f.client.callTool({name:'get_status',arguments:{}})).toMatchObject({isError:false});
  const status=await new Promise<number>((resolve,reject)=>{
    const request=httpRequest(f.endpoint,{method:'POST',headers:{host:`[0:0:0:0:0:0:0:1]:${reserved.port}`,authorization:'Bearer mcp-synthetic-secret'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode!));});
    request.on('error',reject);request.end();
  });
  expect(status).toBe(403);
},60_000);

it('fails an occupied configured MCP port without fallback and releases startup ownership',async()=>{
  const reserved=await reserveAddress('127.0.0.1');
  try {
    await expect(fixture('external',1,undefined,'127.0.0.1','127.0.0.1',reserved.port)).rejects.toMatchObject({code:'EADDRINUSE'});
    expect(existsSync(join(roots.at(-1)!,'.saivage','locks','runtime.lock'))).toBe(false);
  } finally {await closeServer(reserved.server);}
  const f=await fixture('external',1,undefined,'127.0.0.1','127.0.0.1',reserved.port);
  expect(new URL(f.endpoint).port).toBe(String(reserved.port));
},60_000);

it('serves the real SDK client without an internal Analyst route, preserving history and direct attribution',async()=>{
  const f=await fixture();
  expect(new URL(f.endpoint).hostname).toBe('127.0.0.1');
  const initialized=await fetch(f.endpoint,{method:'POST',headers:{authorization:'Bearer mcp-synthetic-secret','content-type':'application/json',accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'untrusted-client',version:'1'},_meta:{principal:'forged-client',model:'forged-model'}}})});
  const initialization=await initialized.json() as {result:{_meta:{saivage:{principal:string;project_identity_digest:string}}}};
  expect(initialization.result._meta.saivage).toMatchObject({principal:'test-operator',project_identity_digest:new URL(f.endpoint).pathname.split('/').at(-1)});
  expect(JSON.stringify(initialization)).not.toContain(f.root);
  expect(JSON.stringify(initialization)).not.toContain('mcp-synthetic-secret');
  expect(JSON.stringify(initialization)).not.toContain('forged-model');
  const tools=await f.client.listTools();
  expect(tools.tools).toEqual(surfaceToolDefinitions(f.app.server.runtimeApplication.externalAnalystOperations!.surface).map(({function:tool})=>({name:tool.name,description:tool.description,inputSchema:{...tool.parameters,type:'object'}})));
  expect(tools.tools.map(tool=>tool.name)).toEqual(expect.arrayContaining(['read','write','get_status','mcp_catalog_refresh']));
  expect(tools.tools.some(tool=>tool.name==='delete_card')).toBe(false);
  const resource=await f.client.readResource({uri:'saivage://analyst/context'});
  expect(JSON.parse((resource.contents[0] as {text:string}).text)).toMatchObject({mode:'external',principal:'test-operator'});
  expect(await f.client.callTool({name:'get_status',arguments:{}})).toMatchObject({isError:false});
  expect(await f.client.callTool({name:'get_card',arguments:{id:'project',section:'summary'}})).toMatchObject({isError:false});
  expect(await f.client.callTool({name:'get_tree',arguments:{rootId:'project'}})).toMatchObject({isError:false});
  expect(await f.client.callTool({name:'read',arguments:{path:'record:///brief.md?card=project'}})).toMatchObject({isError:false});
  expect(await f.client.callTool({name:'write',arguments:{path:'record:///brief.md?card=project',content:'External accepted requirements'}})).toMatchObject({isError:false});
  await expect(f.client.callTool({name:'write',arguments:{path:'record:///brief.md?card=project',content:42}})).rejects.toThrow('invalid');
  expect(await f.client.callTool({name:'write',arguments:{path:'record:///brief.md?card=project&v=1',content:'Must not rewrite history'}})).toMatchObject({isError:true});
  expect(await f.client.callTool({name:'write',arguments:{path:'record:///brief.md?card=project&unknown=1',content:'Must not normalize'}})).toMatchObject({isError:true});
  expect(f.app.server.runtimeApplication.cardStore.readRecordCurrent('project','brief.md')).toMatchObject({kind:'found',value:{projection:{accepted:{author:{kind:'external-agent',principal:'test-operator'}}}}});
  expect(await f.client.callTool({name:'queue_notification',arguments:{card_id:'project',kind:'context',body:'A direct note',urgency:'normal'}})).toMatchObject({isError:false});
  expect(await f.client.callTool({name:'stop_project',arguments:{}})).toMatchObject({isError:false});
  const identity=await fetch(`${appOrigin(f.app)}/api/chat`,{headers:{authorization:'Bearer rest-synthetic-secret'}});
  expect(await identity.json()).toMatchObject({mode:'external',internal_enabled:false,external_enabled:true,session_id:'agent:analyst:global'});
  const denied=await fetch(`${appOrigin(f.app)}/api/chat`,{method:'POST',headers:{authorization:'Bearer rest-synthetic-secret','content-type':'application/json'},body:JSON.stringify({content:'Must not run.'})});
  expect(denied.status).toBe(409);expect(await denied.json()).toMatchObject({error:'analyst_disabled'});
  await expect(f.app.server.runtimeApplication.analystRuntime.submit({userContent:'Must not run.'})).rejects.toBeInstanceOf(AnalystDisabledError);
  expect(readFileSync(f.index)).toEqual(f.before);
  await sharp({create:{width:3,height:2,channels:3,background:'#123456'}}).png().toFile(join(f.root,'synthetic.png'));
  const image=await f.client.callTool({name:'view_image',arguments:{path:'synthetic.png'}});
  expect(image).toMatchObject({isError:false,content:[{type:'image',mimeType:'image/png'}]});
  const block=(image.content as Array<{data:string}>)[0]!;
  expect((await sharp(Buffer.from(block.data,'base64')).metadata()).width).toBe(3);
  expect(readFileSync(f.index)).toEqual(f.before);
  expect(new EventQueryService(f.root).queryExternalToolCalls()).toEqual(expect.arrayContaining([expect.objectContaining({principal:'test-operator',tool:'write',outcome:'ok'})]));
  expect(await f.client.callTool({name:'restart_server',arguments:{}})).toMatchObject({structuredContent:{result:{data:{restart:'confirmation_required'}}}});
},60_000);

it('advertises standalone workspace offers in full and reduced SDK lists', async () => {
  const full = await fixture('external', 1, undefined, '127.0.0.1', undefined, undefined, 'all');
  const { tools } = await full.client.listTools();
  expect(tools.map(tool => tool.name)).toEqual(full.app.server.runtimeApplication.cardStore.workflows.analyst.tools.map(tool => tool.name));
  expect(tools).toEqual(surfaceToolDefinitions(full.app.server.runtimeApplication.externalAnalystOperations!.surface)
    .map(({ function: { name, description, parameters } }) => ({ name, description, inputSchema: { ...parameters, type: 'object' } })));
  for (const name of ['read', 'glob', 'grep']) {
    const tool = tools.find(tool => tool.name === name)!;
    expectWorkspaceOffer('global', { name, description: tool.description!, parameters: tool.inputSchema });
  }
  const reduced = await fixture('external', 1, undefined, '127.0.0.1', undefined, undefined, ['grep']);
  expect((await reduced.client.listTools()).tools).toEqual(tools.filter(tool => tool.name === 'grep'));
}, 60_000);

it('advertises line ranges and returns matching bounded text and structured pages to the authenticated SDK', async () => {
  const f = await fixture('external', 1, undefined, '127.0.0.1', undefined, undefined, ['read']);
  const path = 'range.txt';
  const line = 'α'.repeat(250);
  writeFileSync(join(f.root, path), `omit\nbefore\n${line}\nafter\nomit`);
  const { tools } = await f.client.listTools();
  const advertisedRead = tools.find(tool => tool.name === 'read');
  expect(tools.map(tool => tool.name)).toEqual(['read']);
  expectWorkspaceOffer('global', { name: 'read', description: advertisedRead!.description!, parameters: advertisedRead!.inputSchema });
  expect(advertisedRead?.inputSchema).toMatchObject({
    additionalProperties: false,
    properties: { position: { anyOf: expect.arrayContaining([expect.objectContaining({
      additionalProperties: false, required: ['kind', 'start_line', 'end_line'],
      properties: expect.objectContaining({
        kind: { const: 'lines' }, start_line: { type: 'integer' }, end_line: { type: 'integer' },
        page: expect.objectContaining({ additionalProperties: false, required: ['item_index', 'item_byte_offset'] }),
      }),
    })]) } },
  });
  const position = { kind: 'lines', start_line: 2, end_line: 4 };
  const read = async (response_bytes: number, page?: CollectionPosition) => {
    const result = await f.client.callTool({ name: 'read', arguments: {
      path, response_bytes, position: { ...position, ...(page ? { page } : {}) },
    } });
    expect(result.isError).toBe(false);
    expect(result.content).toEqual([{ type: 'text', text: expect.any(String) }]);
    const [{ text }] = result.content as Array<{ text: string }>;
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(response_bytes);
    expect(JSON.parse(text)).toEqual((result.structuredContent as { result: unknown }).result);
    return JSON.parse(text);
  };
  const first = await read(512);
  expect(first).toMatchObject({ success: true, data: { path, lines: {
    total: 3, items: [{ line: 2, text: 'before' }], next: { item_index: 1, item_byte_offset: 0 },
  } } });
  const page = first.data.lines.next;
  expect(await read(1024, page)).toMatchObject({ success: true, data: { path, lines: {
    total: 3, position: page, items: [{ line: 3, text: line }, { line: 4, text: 'after' }], next: null,
  } } });
  await expect(f.client.callTool({ name: 'read', arguments: { path, position: { ...position, end_line: 1 } } }))
    .resolves.toMatchObject({ isError: true, structuredContent: { result: { success: false } } });
  await expect(f.client.callTool({ name: 'read', arguments: { path, position: { ...position, end_line: 2 ** 53 } } }))
    .rejects.toMatchObject({ code: ErrorCode.InvalidParams });
}, 60_000);

it('executes only the selected mutation subset over TCP, with canonical effects, audit, and receipts', async () => {
  const selection = ['create_card', 'reopen_card', 'cancel_card', 'delete_card', 'read', 'edit'];
  const f = await fixture('external', 1, undefined, '127.0.0.1', undefined, undefined, selection);
  const application = f.app.server.runtimeApplication;
  const cards = application.cardStore;
  const compiled = cards.workflows.analyst.tools;
  const expectedNames = compiled.filter(({ name }) => selection.includes(name)).map(({ name }) => name);
  expect(expectedNames).toEqual(selection);
  expect(compiled.map(({ name }) => name)).toContain('get_status');
  const { tools } = await f.client.listTools();
  expect(tools.map(({ name }) => name)).toEqual(expectedNames);
  expect(tools).toEqual(surfaceToolDefinitions(application.externalAnalystOperations!.surface)
    .map(({ function: { name, description, parameters } }) => ({ name, description, inputSchema: { ...parameters, type: 'object' } })));
  const resource = await f.client.readResource({ uri: 'saivage://analyst/context' });
  expect(JSON.parse((resource.contents[0] as { text: string }).text)).toMatchObject({ mode: 'external', principal: 'test-operator' });
  const createSchema = tools.find(({ name }) => name === 'create_card')!.inputSchema;
  expect(createSchema).toMatchObject({
    additionalProperties: false,
    required: expect.arrayContaining(['parent', 'type', 'title', 'bootstrap_content']),
    properties: { type: { enum: cards.workflows.cardTypeVocabulary } },
  });
  expect(createSchema.properties).not.toHaveProperty('depends_on');

  const transcript = readConversation(f.root, 'agent:analyst:global');
  const calls = new EventQueryService(f.root);
  const readHead = (id: string) => readFileSync(cardHeadFile(f.root, id));
  const call = (name: string, args: Record<string, unknown>) => f.client.callTool({ name, arguments: args });
  const childInput = { parent: 'project', type: 'code', title: 'First wire child', bootstrap_content: 'Initial wire requirements' };
  const initialRoot = readHead('project');
  const beforeAudit = listControlActions(f.root);

  const unauthenticated = await fetch(f.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_card', arguments: childInput } }),
  });
  await unauthenticated.text();
  expect(unauthenticated.status).toBe(401);
  expect(readHead('project')).toEqual(initialRoot);
  expect(cards.listChildren('project')).toEqual([]);
  expect(calls.queryExternalToolCalls()).toEqual([]);
  expect(listControlActions(f.root)).toEqual(beforeAudit);

  for (const [name, args] of [
    ['get_status', {}],
    ['unknown_fixture_tool', {}],
    ['create_card', { ...childInput, depends_on: [] }],
  ] as const) {
    await expect(call(name, args)).rejects.toMatchObject({ code: ErrorCode.InvalidParams });
  }
  expect(listControlActions(f.root)).toEqual(beforeAudit);
  expect(calls.queryExternalToolCalls().map(({ execution }) => execution)).toEqual([
    'rejected_before_execution', 'rejected_before_execution', 'rejected_before_execution',
  ]);
  expect(readHead('project')).toEqual(initialRoot);
  expect(cards.listChildren('project')).toEqual([]);

  const expectDenial = async (name: string, args: Record<string, unknown>, reason: string) => {
    expect(await call(name, args)).toMatchObject({
      isError: true, structuredContent: { result: { data: { code: 'analyst_mutation_denied', reason } } },
    });
  };
  await expectDenial('cancel_card', { cardId: 'project' }, 'root project card cannot be cancelled');
  await expectDenial('delete_card', { ids: ['project'] }, 'root project card cannot be deleted');
  expect(readHead('project')).toEqual(initialRoot);
  expect(cards.listChildren('project')).toEqual([]);

  const author = { kind: 'external-agent', principal: 'test-operator' };
  for (const [id, title] of [['card-a', childInput.title], ['card-b', 'Second wire child']] as const) {
    expect(await call('create_card', { ...childInput, title })).toMatchObject({
      isError: false, structuredContent: { result: { data: { card: { id, lifecycle: { status: 'backlog' } } } } },
    });
    expect(cards.read(id)).toMatchObject({ id, title, created_by: 'external:test-operator', lifecycle: { status: 'backlog' } });
    expect(cards.readRecordCurrent(id, 'brief.md')).toMatchObject({
      kind: 'found', value: { projection: { accepted: { author, content: childInput.bootstrap_content }, draft: null } },
    });
  }
  expect(cards.listChildren('project')).toEqual(['card-a', 'card-b']);
  const beforeRetiredCall = ['project', 'card-a', 'card-b'].map(readHead);
  const auditBeforeRetiredCall = listControlActions(f.root);
  await expect(call('reorder_child', { parentId: 'project', orderedChildIds: ['card-b', 'card-a'] }))
    .rejects.toMatchObject({ code: ErrorCode.InvalidParams });
  expect(['project', 'card-a', 'card-b'].map(readHead)).toEqual(beforeRetiredCall);
  expect(listControlActions(f.root)).toEqual(auditBeforeRetiredCall);
  expect(cards.listChildren('project')).toEqual(['card-a', 'card-b']);

  settleCard(cards, 'card-a', 'blocked');
  settleCard(cards, 'card-b', 'failed');
  expect(cards.read('card-a')?.lifecycle.status).toBe('blocked');
  expect(cards.read('card-b')?.lifecycle.status).toBe('failed');
  expect(await call('cancel_card', { cardId: 'card-a' })).toMatchObject({
    isError: false, structuredContent: { result: { data: { status: 'cancelled', cancelled_card_ids: ['card-a'] } } },
  });
  expect(cards.read('card-a')?.lifecycle.status).toBe('cancelled');
  expect(await call('reopen_card', { cardId: 'card-b' })).toMatchObject({
    isError: false, structuredContent: { result: { data: { card: { id: 'card-b', lifecycle: { status: 'changed' } } } } },
  });
  expect(cards.read('card-b')?.lifecycle.status).toBe('changed');

  const path = 'record:///brief.md?card=card-b';
  const new_string = 'Edited wire requirements';
  const beforeEdit = cards.readRecordCurrent('card-b', 'brief.md');
  if (beforeEdit.kind !== 'found' || !beforeEdit.value.projection) throw new Error('Missing current brief before edit.');
  expect(await call('edit', { path, old_string: childInput.bootstrap_content, new_string })).toMatchObject({ isError: false });
  const edited = cards.readRecordCurrent('card-b', 'brief.md');
  expect(edited).toMatchObject({
    kind: 'found', value: { projection: { accepted: { author, content: new_string }, draft: null } },
  });
  if (edited.kind !== 'found' || !edited.value.projection) throw new Error('Missing current brief after edit.');
  expect(edited.value.projection.headId).not.toBe(beforeEdit.value.projection.headId);
  expect(await call('read', { path })).toMatchObject({
    isError: false, structuredContent: { result: { data: {
      head_id: edited.value.projection.headId, content_author: author, content: { content: new_string },
    } } },
  });

  const runningId = 'card-b';
  cards.setStatus(runningId, 'running');
  expect(application.runtimeApi.getStatus().status).toBe('stopped');
  const existing = ['project', 'card-a', 'card-b'];
  const runningHeads = existing.map(readHead);
  const members = cards.listChildren('project');
  const historyPaths = existing.map((id) => cardHistoryRoot(f.root, id));
  const historyEntries = () => historyPaths.map((directory) => readdirSync(directory).sort());
  const beforeRunningDenial = historyEntries();
  const priorAuditIds = new Set(listControlActions(f.root).map(({ id }) => id));
  const priorReceipts = calls.queryExternalToolCalls().length;

  await expectDenial('delete_card', { ids: [runningId] }, `card '${runningId}' is running`);
  const newAudit = listControlActions(f.root).filter(({ id }) => !priorAuditIds.has(id));
  expect(newAudit).toHaveLength(1);
  expect(newAudit).toMatchObject([{
    actor: 'external:test-operator', surface: 'mcp', action: 'card.delete', safety_class: 'destructive',
    target_id: runningId, outcome: 'denied',
  }]);
  const newReceipts = calls.queryExternalToolCalls().slice(priorReceipts);
  expect(newReceipts).toHaveLength(1);
  expect(newReceipts).toMatchObject([{ principal: 'test-operator', tool: 'delete_card', execution: 'executed', outcome: 'denied' }]);
  expect(existing.map(readHead)).toEqual(runningHeads);
  expect(cards.listChildren('project')).toEqual(members);
  expect(cards.read(runningId)?.lifecycle.status).toBe('running');
  expect(historyEntries()).toEqual(beforeRunningDenial);
  cards.stopRunning(runningId);

  const ids = ['card-b', 'card-a'];
  expect(await call('delete_card', { ids })).toMatchObject({
    isError: false, structuredContent: { result: { data: { deleted: ['card-a', 'card-b'], top_level_deleted: ids } } },
  });
  expect(cards.listChildren('project')).toEqual([]);
  expect(cards.read('project')).toMatchObject({ active_child_order: ['card-a', 'card-b'], child_membership: ['card-a', 'card-b'] });
  for (const id of ids) {
    expect(cards.read(id)).toBeNull();
    const head = JSON.parse(readHead(id).toString('utf8'));
    const tombstone = cardTombstoneArtifactSchema.parse(JSON.parse(readFileSync(cardHistoryFile(f.root, id, head.ordinary.entry_id), 'utf8')));
    expect(tombstone.change.changed_by_actor).toBe('external:test-operator');
  }

  const audit = listControlActions(f.root);
  for (const [action, safety_class, target_id, outcome] of [
    ['card.create', 'low', null, 'ok'],
    ['card.cancel', 'destructive', 'project', 'denied'],
    ['card.cancel', 'destructive', 'card-a', 'ok'],
    ['card.reopen', 'low', 'card-b', 'ok'],
    ['record.edit', 'low', path, 'ok'],
    ['card.delete', 'destructive', 'project', 'denied'],
    ['card.delete', 'destructive', ids.join(','), 'ok'],
  ]) {
    expect(audit).toContainEqual(expect.objectContaining({ actor: 'external:test-operator', surface: 'mcp', action, safety_class, target_id, outcome }));
  }
  const receipts = calls.queryExternalToolCalls();
  expect(receipts.map(({ tool, execution, outcome }) => [tool, execution, outcome])).toEqual([
    ['<unsupported>', 'rejected_before_execution', 'error'],
    ['<unsupported>', 'rejected_before_execution', 'error'],
    ['create_card', 'rejected_before_execution', 'error'],
    ['cancel_card', 'executed', 'denied'],
    ['delete_card', 'executed', 'denied'],
    ['create_card', 'executed', 'ok'],
    ['create_card', 'executed', 'ok'],
    ['<unsupported>', 'rejected_before_execution', 'error'],
    ['cancel_card', 'executed', 'ok'],
    ['reopen_card', 'executed', 'ok'],
    ['edit', 'executed', 'ok'],
    ['read', 'executed', 'ok'],
    ['delete_card', 'executed', 'denied'],
    ['delete_card', 'executed', 'ok'],
  ]);
  expect(new Set(receipts.map(({ id }) => id)).size).toBe(receipts.length);
  for (const receipt of receipts) expect(receipt).toMatchObject({
    principal: 'test-operator', project_identity_digest: new URL(f.endpoint).pathname.split('/').at(-1),
  });
  expect(JSON.stringify(receipts)).not.toContain(new_string);
  expect(application.runtimeApi.getStatus().status).toBe('stopped');
  expect(readConversation(f.root, 'agent:analyst:global')).toEqual(transcript);
  expect(readFileSync(f.index)).toEqual(f.before);
}, 60_000);

it('reopens a legitimately failed root over TCP without launching work or adding an Analyst turn', async () => {
  const f = await fixture('external', 1, undefined, '127.0.0.1', undefined, undefined, ['reopen_card']);
  const { cardStore: cards, runtimeApi } = f.app.server.runtimeApplication;
  const transcript = readConversation(f.root, 'agent:analyst:global');
  settleCard(cards, 'project', 'failed');
  expect(cards.read('project')?.lifecycle.status).toBe('failed');
  expect(runtimeApi.getStatus().status).toBe('stopped');
  expect(await f.client.callTool({ name: 'reopen_card', arguments: { cardId: 'project' } })).toMatchObject({
    isError: false, structuredContent: { result: { data: { card: { id: 'project', lifecycle: { status: 'changed' } } } } },
  });
  expect(cards.read('project')?.lifecycle.status).toBe('changed');
  expect(runtimeApi.getStatus().status).toBe('stopped');
  expect(listControlActions(f.root)).toContainEqual(expect.objectContaining({
    actor: 'external:test-operator', surface: 'mcp', action: 'card.reopen', safety_class: 'low', target_id: 'project', outcome: 'ok',
  }));
  expect(new EventQueryService(f.root).queryExternalToolCalls()).toEqual([expect.objectContaining({
    principal: 'test-operator', tool: 'reopen_card', execution: 'executed', outcome: 'ok',
  })]);
  expect(readConversation(f.root, 'agent:analyst:global')).toEqual(transcript);
  expect(readFileSync(f.index)).toEqual(f.before);
}, 60_000);

it.each(['external','both'] as const)('executes observed tools through authenticated MCP in %s mode without adding an internal turn',async(mode)=>{
  const f=await fixture(mode);
  const transcript = readConversation(f.root, 'agent:analyst:global');
  const tools=await f.client.listTools();
  expect(tools.tools.map(tool=>tool.name)).toEqual(expect.arrayContaining(['list_observed_collections','query_observed_collections']));
  const queryTool = tools.tools.find(tool => tool.name === 'query_observed_collections')!;
  for (const [name, field] of Object.entries(queryObservedCollectionsInputSchema.shape)) {
    expect(field.description?.trim()).toBeTruthy();
    expect(queryTool.inputSchema.properties?.[name]).toMatchObject({ description: field.description });
  }
  const listed=await f.client.callTool({name:'list_observed_collections',arguments:{}});
  expect(listed).toMatchObject({isError:false,structuredContent:{result:{data:{collections:[],hits:[],coverage:{exhaustive:false}}}}});
  for (const args of [
    { collections: ['private-docs', 'private-docs'], query: 'private-observed-query-canary' },
    { collections: ['private-docs'], query: 'é'.repeat(2048) + 'x' },
  ]) {
    await expect(f.client.callTool({ name: queryTool.name, arguments: args })).rejects.toMatchObject({
      code: ErrorCode.InvalidParams,
      message: expect.stringMatching(/^(?:MCP error -32602: )*Tool unavailable or arguments invalid\.$/),
      data: undefined,
    });
  }
  const queried=await f.client.callTool({name:'query_observed_collections',arguments:{collections:['missing'],query:'private-observed-query-canary'}});
  expect(queried).toMatchObject({isError:true});
  expect(readFileSync(f.index)).toEqual(f.before);
  expect(readConversation(f.root, 'agent:analyst:global')).toEqual(transcript);
  const receipts=new EventQueryService(f.root).queryExternalToolCalls();
  expect(receipts.map(({ tool, execution, outcome }) => [tool, execution, outcome])).toEqual([
    ['list_observed_collections', 'executed', 'ok'],
    ['query_observed_collections', 'rejected_before_execution', 'error'],
    ['query_observed_collections', 'rejected_before_execution', 'error'],
    ['query_observed_collections', 'executed', 'error'],
  ]);
  expect(JSON.stringify(receipts)).not.toContain('private-docs');
  expect(JSON.stringify(receipts)).not.toContain('é');
  expect(JSON.stringify(receipts)).not.toContain('private-observed-query-canary');
  expect(JSON.stringify(receipts)).not.toContain('exhaustive');
},60_000);

it.each(['internal','both'] as const)('settles and projects a real internal observed-tool turn in %s mode',async(mode)=>{
  const requests:unknown[]=[];
  const provider=createServer(async(request,response)=>{
    requests.push(await readJsonRequest(request));
    if(requests.length===1)sendToolCall(response,'observed-list-call','list_observed_collections',{});
    else sendFinalMessage(response,'No source collections are configured; ordinary source reads remain available.');
  });
  const port=await listen(provider);
  try {
    let app:App;let root:string;
    if(mode==='both')({app,root}=await fixture('both',port));
    else {
      root=mkdtempSync(join(tmpdir(),'internal-observed-'));roots.push(root);
      writeProductionConfig(root,productionTestConfig(port));initializeProject(root);
      app=await startApp({projectRoot:root,createRuntime:false,analystMode:'internal',env:{NODE_ENV:'test',LOG_LEVEL:'silent',SAIVAGE_HOST:'127.0.0.1',SAIVAGE_PORT:'0',SAIVAGE_API_TOKEN:'rest-synthetic-secret'}});
      apps.push(app);
    }
    await app.server.runtimeApplication.analystRuntime.submit({userContent:'Discover available source views without starting the project.'});
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[0])).toContain('list_observed_collections');
    expect(JSON.stringify(requests[1])).toContain('exhaustive');
    const retained=JSON.stringify(readConversation(root,'agent:analyst:global'));
    expect(retained).toContain('list_observed_collections');expect(retained).toContain('exhaustive');
    expect(new EventQueryService(root).queryExternalToolCalls()).toEqual([]);
    expect(app.server.runtimeApplication.runtimeApi.getStatus().status).toBe('stopped');
  } finally {await closeServer(provider);}
},60_000);

it('overlaps two external clients with a genuine internal turn in both mode without claiming a shared conversation',async()=>{
  let entered=false;let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const provider=createServer(async(request,response)=>{await readJsonRequest(request);entered=true;await held;sendFinalMessage(response,'Internal turn completed.');});
  const port=await listen(provider);
  try {
    const f=await fixture('both',port);
    const internal=f.app.server.runtimeApplication.analystRuntime.submit({userContent:'A harmless internal request.'});
    await waitFor(()=>entered,'internal provider entry');
    const second=new Client({name:'second-client',version:'1'});clients.push(second);
    await second.connect(new StreamableHTTPClientTransport(new URL(f.endpoint),{requestInit:{headers:{authorization:'Bearer mcp-synthetic-secret'}}}));
    const results=await Promise.all([
      f.client.callTool({name:'write',arguments:{path:'record:///brief.md?card=project',content:'First admitted external edit'}}),
      second.callTool({name:'write',arguments:{path:'record:///brief.md?card=project',content:'Second admitted external edit'}}),
      second.callTool({name:'queue_notification',arguments:{card_id:'project',kind:'context',body:'Concurrent note',urgency:'normal'}}),
      f.client.callTool({name:'stop_project',arguments:{}}),
      second.callTool({name:'stop_project',arguments:{}}),
    ]);
    expect(results.every(result=>result.isError===false)).toBe(true);
    release();expect(await internal).toMatchObject({sessionId:'agent:analyst:global'});
    const calls=new EventQueryService(f.root).queryExternalToolCalls();
    expect(calls.filter(call=>call.tool==='write')).toHaveLength(2);
    expect(calls.filter(call=>call.tool==='queue_notification')).toHaveLength(1);
    expect(calls.filter(call=>call.tool==='stop_project')).toHaveLength(2);
    expect(f.app.server.runtimeApplication.cardStore.readRecordCurrent('project','brief.md')).toMatchObject({kind:'found',value:{projection:{accepted:{content:expect.stringMatching(/^(First|Second) admitted external edit$/)}}}});
  } finally {release();await closeServer(provider);}
},60_000);

it('authenticates all methods and rejects unsafe protocol envelopes before tool execution',async()=>{
  const f=await fixture('external',1,undefined,'0.0.0.0');
  expect(new URL(f.endpoint).hostname).toBe('127.0.0.1');
  expect(f.app.server.fastify.server.address()).toMatchObject({address:'0.0.0.0'});
  const request=async(url:string,headers:Record<string,string>={},method='POST',body:unknown={jsonrpc:'2.0',id:7,method:'tools/list'})=>{
    const response=await fetch(url,{method,headers:{authorization:'Bearer mcp-synthetic-secret','content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25',...headers},...(method==='GET'?{}:{body:JSON.stringify(body)})});
    const text=await response.text();expect(text).not.toContain('mcp-synthetic-secret');return response.status;
  };
  expect(await request(f.endpoint,{authorization:''})).toBe(401);
  expect(await request(f.endpoint,{authorization:''},'GET')).toBe(401);
  expect(await request(f.endpoint,{authorization:'Bearer rest-synthetic-secret'})).toBe(401);
  expect(await request(f.endpoint,{origin:'http://127.0.0.1'})).toBe(403);
  const badHost=await new Promise<number>((resolve,reject)=>{
    const request=httpRequest(f.endpoint,{method:'POST',headers:{host:'localhost:123',authorization:'Bearer mcp-synthetic-secret','content-type':'application/json'}},response=>{response.resume();response.on('end',()=>resolve(response.statusCode!));});
    request.on('error',reject);request.end('{}');
  });
  expect(badHost).toBe(403);
  expect(await request(`${f.endpoint}?token=synthetic`)).toBe(400);
  expect(await request(f.endpoint.replace(/[^/]+$/u,'wrong-project'))).toBe(404);
  expect(await request(f.endpoint,{},'GET')).toBe(405);
  expect(await request(f.endpoint,{},'DELETE')).toBe(405);
  expect(await request(f.endpoint,{'mcp-protocol-version':'2024-11-05'})).toBe(400);
  expect(await request(f.endpoint,{'mcp-protocol-version':''})).toBe(400);
  expect(await request(f.endpoint,{},'POST',[{jsonrpc:'2.0',id:7,method:'tools/list'}])).toBe(400);
  expect(await request(f.endpoint,{'mcp-session-id':'client-selected'})).toBe(400);
  await expect(f.client.callTool({name:'delete_card',arguments:{ids:['project']}})).rejects.toThrow();
  expect(new EventQueryService(f.root).queryExternalToolCalls()).toHaveLength(1);
  const restDenied=await fetch(`${appOrigin(f.app)}/api/state`,{headers:{authorization:'Bearer mcp-synthetic-secret'}});
  expect(restDenied.status).toBe(401);
  const receipts=await fetch(`${appOrigin(f.app)}/api/external-tool-calls`,{headers:{authorization:'Bearer rest-synthetic-secret'}});
  expect(await receipts.json()).toMatchObject({total:1,external_tool_calls:[{principal:'test-operator',tool:'<unsupported>',execution:'rejected_before_execution'}]});
},60_000);

it('keeps process ownership across client closure, joins disconnected work, and contains processes on App stop',async()=>{
  const f=await fixture();
  const started=await f.client.callTool({name:'run_command',arguments:{command:'timeout -k 1s 20s sleep 15',wait:false}});
  const id=(started.structuredContent as {result:{data:{process_id:string}}}).result.data.process_id;
  expect(typeof id).toBe('string');
  expect(f.app.server.runtimeApplication.processRunner.get(id)).toMatchObject({agent_session_id:null,owner_id:'external:test-operator'});
  expect(await f.client.callTool({name:'run_command',arguments:{command:`timeout -k 1s 5s bash -c 'test -z "$SAIVAGE_ANALYST_MCP_TOKEN" && test -z "$SAIVAGE_API_TOKEN" && printf private-env-absent'`,wait:true}})).toMatchObject({isError:false,structuredContent:{result:{data:{exit_code:0,stdout:'private-env-absent'}}}});
  await f.client.close();clients.splice(clients.indexOf(f.client),1);
  const replacement=new Client({name:'replacement-client',version:'1'});clients.push(replacement);
  await replacement.connect(new StreamableHTTPClientTransport(new URL(f.endpoint),{requestInit:{headers:{authorization:'Bearer mcp-synthetic-secret'}}}));
  expect(await replacement.callTool({name:'wait_process',arguments:{process_id:id,timeout_ms:0}})).toMatchObject({isError:false});
  expect(await replacement.callTool({name:'kill_process',arguments:{process_id:id}})).toMatchObject({isError:false});
  expect(await replacement.callTool({name:'wait_process',arguments:{process_id:id}})).toMatchObject({isError:true});
  const abort=new AbortController();
  const delivered=fetch(f.endpoint,{method:'POST',signal:abort.signal,headers:{authorization:'Bearer mcp-synthetic-secret','content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-11-25'},
    body:JSON.stringify({jsonrpc:'2.0',id:99,method:'tools/call',params:{name:'run_command',arguments:{command:"timeout -k 1s 10s bash -c 'touch entered; sleep 0.2; touch completed'",wait:true}}})}).catch(()=>null);
  await waitFor(()=>existsSync(join(f.root,'entered')),'external executor entry');abort.abort();await delivered;
  await waitFor(()=>existsSync(join(f.root,'completed')),'disconnected command completion');
  await waitFor(()=>new EventQueryService(f.root).queryExternalToolCalls().filter(call=>call.tool==='run_command').length===3,'disconnected call receipt');
  const background=await replacement.callTool({name:'run_command',arguments:{command:'timeout -k 1s 20s sleep 15',wait:false}});
  const backgroundId=(background.structuredContent as {result:{data:{process_id:string}}}).result.data.process_id;
  const processes=f.app.server.runtimeApplication.processRunner;
  expect(processes.get(backgroundId)).toMatchObject({status:'running',owner_id:'external:test-operator'});
  const active=f.app.server.runtimeApplication.externalAnalystOperations!.invoke('run_command',{
    command:"timeout -k 1s 20s bash -c 'touch shutdown-entered; sleep 15'",wait:true,
  });
  await waitFor(()=>existsSync(join(f.root,'shutdown-entered')),'shutdown invocation entry');
  const report=await f.app.stop();apps.splice(apps.indexOf(f.app),1);
  expect(report.warnings).toEqual([]);
  expect(await active).toMatchObject({kind:'executed',execution:{providerOutcome:{kind:'succeeded',data:{status:'killed'}}}});
  expect(processes.list().some(record=>record.status==='running')).toBe(false);
  await expect(f.app.server.runtimeApplication.externalAnalystOperations!.invoke('get_status',{})).rejects.toThrow('admission is closed');
},60_000);

it('returns ordered images from a real synthetic outbound MCP server through the inbound SDK without an Analyst transcript',async()=>{
  const png=await sharp({create:{width:4,height:2,channels:3,background:'#00ff00'}}).png().toBuffer();
  const calls:string[]=[];
  let nativeError=false;
  const outbound=createServer(async(request,response)=>{
    const body=await readJsonRequest(request) as {id?:number;method:string}; calls.push(body.method);
    if(body.method==='notifications/initialized'){response.writeHead(202);response.end();return;}
    const result=body.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'synthetic-images',version:'1'}}:
      body.method==='tools/list'?{tools:[{name:'screen',description:'Synthetic image',inputSchema:{type:'object',properties:{},additionalProperties:false}}]}:
      {isError:nativeError,content:[{type:'text',text:'ordered-before'},{type:'image',mimeType:'image/png',data:png.toString('base64')},{type:'text',text:'ordered-after'}]};
    response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result}));
  });
  const port=await listen(outbound);
  try {
    const f=await fixture('external',1,config=>{config.agents[config.analyst_agent]!.capabilities.grants.push({tools:['mcp_server_set_scope']});config.mcpServers={images:{format_version:1,policy:{controllerCardId:'project',exposure:'subtree'},transport:'streamable-http',url:`http://127.0.0.1:${port}`,autostart:true,disabled:false}};});
    const offered = await f.client.listTools();
    expect(offered.tools.map(tool => tool.name)).not.toContain('mcp_server_control');
    expect(offered.tools.map(tool => tool.name)).not.toContain('mcp_server_set_scope');
    await expect(f.client.callTool({name:'mcp_server_control',arguments:{serverName:'images',action:'stop'}})).rejects.toThrow('unavailable');
    await expect(f.client.callTool({name:'mcp_server_set_scope',arguments:{serverName:'images',policy:{controllerCardId:'project',exposure:'card'}}})).rejects.toThrow('unavailable');
    const discovered=await f.client.callTool({name:'mcp_tools',arguments:{serverName:'images'}});
    const data=(discovered.structuredContent as {result:{data:{bindingId:string;catalogId:string}}}).result.data;
    const result=await f.client.callTool({name:'mcp_tool_call',arguments:{serverName:'images',bindingId:data.bindingId,catalogId:data.catalogId,toolName:'screen',args:{}}});
    expect(result.isError).toBe(false);
    expect((result.content as Array<{type:string}>).map(block=>block.type)).toEqual(['text','image','text']);
    const image=(result.content as Array<{data?:string}>)[1]!;
    expect(await sharp(Buffer.from(image.data!,'base64')).metadata()).toMatchObject({format:'png',width:4,height:2});
    expect(calls.filter(method=>method==='tools/call')).toHaveLength(1);
    nativeError=true;
    expect(await f.client.callTool({name:'mcp_tool_call',arguments:{serverName:'images',bindingId:data.bindingId,catalogId:data.catalogId,toolName:'screen',args:{}}})).toMatchObject({isError:true});
    expect(readFileSync(f.index)).toEqual(f.before);
    expect(new EventQueryService(f.root).queryExternalToolCalls()).toEqual(expect.arrayContaining([expect.objectContaining({tool:'mcp_tool_call',outcome:'ok'})]));
  } finally {await closeServer(outbound);}
},60_000);

it('re-enables the same retained identity on a separate internal startup and still rejects a missing required Analyst index',async()=>{
  const f=await fixture();
  await f.client.close();clients.splice(clients.indexOf(f.client),1);
  await f.app.stop();apps.splice(apps.indexOf(f.app),1);
  appendConversationBatch({projectRoot:f.root},buildGlobalAgentIngressRows('agent:analyst:global','11111111-1111-4111-8111-111111111111','Retained internal history',{kind:'not_applicable',reason:'non_model_ingress'}));
  const retained=readConversation(f.root,'agent:analyst:global');
  const retainedIndex=readFileSync(f.index);
  writeProductionConfig(f.root,productionTestConfig(1));
  const inputs={projectRoot:f.root,createRuntime:false,env:{NODE_ENV:'test',LOG_LEVEL:'silent',SAIVAGE_HOST:'127.0.0.1',SAIVAGE_PORT:'0',SAIVAGE_API_TOKEN:'rest-synthetic-secret'}};
  const internal=await startApp(inputs);apps.push(internal);
  expect(internal.server.analystMcpEndpoint).toBeNull();
  expect(internal.server.runtimeApplication.analystAvailability).toEqual({mode:'internal',internal_enabled:true,external_enabled:false});
  expect(readFileSync(f.index)).toEqual(retainedIndex);
  expect(readConversation(f.root,'agent:analyst:global')).toEqual(retained);
  await internal.stop();apps.splice(apps.indexOf(internal),1);
  unlinkSync(f.index);
  await expect(startApp({...inputs,analystMode:'external',analystMcpPort:new URL(f.endpoint).port,
    analystMcpPrincipal:'test-operator',analystMcpTools:'read',env:{...inputs.env,SAIVAGE_ANALYST_MCP_TOKEN:'mcp-synthetic-secret'}})).rejects.toThrow();
  expect(existsSync(f.index)).toBe(false);
},60_000);

it.each(['index','body'] as const)('does not weaken required Analyst canonical %s validation in external-only startup',async damage=>{
  const f=await fixture();
  await f.client.close();clients.splice(clients.indexOf(f.client),1);
  await f.app.stop();apps.splice(apps.indexOf(f.app),1);
  appendConversationBatch({projectRoot:f.root},buildGlobalAgentIngressRows('agent:analyst:global','11111111-1111-4111-8111-111111111111','Retained internal history',{kind:'not_applicable',reason:'non_model_ingress'}));
  const target=damage==='index'?f.index:currentConversationSegmentPath(f.root,'agent:analyst:global');
  writeFileSync(target,'{"malformed":true}\n');
  const corrupt=readFileSync(target);
  await expect(startApp({projectRoot:f.root,createRuntime:false,analystMode:'external',analystMcpPort:new URL(f.endpoint).port,
    analystMcpPrincipal:'test-operator',analystMcpTools:'read',env:{NODE_ENV:'test',LOG_LEVEL:'silent',SAIVAGE_HOST:'127.0.0.1',SAIVAGE_PORT:'0',SAIVAGE_ANALYST_MCP_TOKEN:'mcp-synthetic-secret'}})).rejects.toThrow();
  expect(readFileSync(target)).toEqual(corrupt);
},60_000);

it('uses the actual Supervisor for external Run, Pause, Resume and Stop with scripted provider work',async()=>{
  let entered=false;let release!:()=>void;let releaseLater!:()=>void;let requests=0;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const later=new Promise<void>(resolve=>{releaseLater=resolve;});
  const provider=createServer(async(request,response)=>{
    await readJsonRequest(request);entered=true;requests++;
    if(requests===1){await held;sendToolCall(response,'read-root','get_card',{id:'project',section:'summary'});}
    else {await later;sendFinalMessage(response);}
  });
  const port=await listen(provider);
  try {
    const f=await fixture('external',port,undefined,'127.0.0.1',undefined,undefined,
      ['start_project','pause_runtime','resume_runtime','stop_project','get_status','reopen_card']);
    const { cardStore: cards, runtimeApi } = f.app.server.runtimeApplication;
    const readContextStatus = async () => {
      const { contents } = await f.client.readResource({ uri: 'saivage://analyst/context' });
      return JSON.parse((contents[0] as { text: string }).text).runtime.status;
    };
    expect(await readContextStatus()).toBe('stopped');
    const dormant = cards.create({ parent: 'project', type: 'code', title: 'Dormant intervention target',
      bootstrap_content: 'Synthetic dormant work', created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' } });
    settleCard(cards, dormant.id, 'blocked');
    expect(await f.client.callTool({name:'start_project',arguments:{}})).toMatchObject({isError:false});
    await waitFor(()=>entered,'real root Planner provider entry');
    expect(f.app.server.runtimeApplication.runtimeApi.getActorRuntimeReadModel().cards).toEqual(expect.arrayContaining([expect.objectContaining({cardId:'project'})]));
    expect(await f.client.callTool({name:'pause_runtime',arguments:{}})).toMatchObject({isError:false,structuredContent:{result:{data:{status:'pausing'}}}});
    expect(runtimeApi.getStatus().status).toBe('pausing');
    expect(await f.client.callTool({ name: 'reopen_card', arguments: { cardId: dormant.id } })).toMatchObject({
      isError: true, structuredContent: { result: { data: { code: 'intervention_not_ready' } } },
    });
    expect(cards.read(dormant.id)?.lifecycle.status).toBe('blocked');
    release();
    await waitFor(()=>f.app.server.runtimeApplication.runtimeApi.getStatus().status==='paused','settled cooperative Pause');
    expect(await readContextStatus()).toBe('paused');
    expect(await f.client.callTool({ name: 'reopen_card', arguments: { cardId: dormant.id } })).toMatchObject({ isError: false });
    expect(cards.read(dormant.id)?.lifecycle.status).toBe('changed');
    expect(runtimeApi.getStatus().status).toBe('paused');
    expect(new EventQueryService(f.root).queryExternalToolCalls().filter(({ tool }) => tool === 'reopen_card'))
      .toEqual(['denied', 'ok'].map(outcome => expect.objectContaining({ principal: 'test-operator', execution: 'executed', outcome })));
    expect(listControlActions(f.root)).toEqual(expect.arrayContaining(['denied', 'ok'].map(outcome => expect.objectContaining({
      actor: 'external:test-operator', surface: 'mcp', action: 'card.reopen', safety_class: 'low', target_id: dormant.id, outcome,
    }))));
    expect(await f.client.callTool({name:'resume_runtime',arguments:{}})).toMatchObject({isError:false,structuredContent:{result:{data:{status:'running'}}}});
    await waitFor(()=>requests===2,'resumed original Planner provider entry');
    expect(await f.client.callTool({name:'stop_project',arguments:{}})).toMatchObject({isError:false});
    expect(f.app.server.runtimeApplication.runtimeApi.getStatus().status).toBe('stopped');
    expect(await f.client.callTool({name:'get_status',arguments:{}})).toMatchObject({isError:false});
    expect(readFileSync(f.index)).toEqual(f.before);
  } finally {release();releaseLater();await closeServer(provider);}
},60_000);

it('returns one Webfetch text total in both external MCP representations', async () => {
  const f = await fixture();
  const url = 'https://93.184.216.34/synthetic-text';
  const body = 'Webfetch café 🚀 fixture';
  const bytes = Buffer.byteLength(body, 'utf8');
  const original = globalThis.fetch;
  let intercepted = 0;
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    if (String(input) === url) {
      intercepted++;
      return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/plain' } }));
    }
    if (String(input) === f.endpoint) return original(input, init);
    throw new Error('Unexpected fetch in synthetic Webfetch fixture.');
  });
  try {
    const reply = await f.client.callTool({ name: 'webfetch', arguments: { url } });
    expect(intercepted).toBe(1);
    expect(reply.isError).toBe(false);
    expect(reply.content).toEqual([{ type: 'text', text: expect.any(String) }]);
    const [{ text }] = reply.content as Array<{ text: string }>;
    const result = JSON.parse(text);
    expect(reply.structuredContent).toEqual({ result });
    expect(result).toMatchObject({ success: true, data: {
      kind: 'text', head: body, head_complete: true, fetch_truncated: false,
      head_utf8_bytes: bytes, fetched_text_utf8_bytes: bytes,
    } });
    expect(result.data).not.toHaveProperty('redacted_text_utf8_bytes');
    expect(result.data).not.toHaveProperty('content_url');
    const receipts = new EventQueryService(f.root).queryExternalToolCalls();
    expect(receipts).toEqual([expect.objectContaining({
      principal: 'test-operator', tool: 'webfetch', execution: 'executed', outcome: 'ok',
    })]);
    expect(JSON.stringify(receipts)).not.toContain(body);
  } finally {
    fetch.mockRestore();
  }
});

it('freshly denies a prepared external Webfetch record save after an intervening owner opens a draft',async()=>{
  const f=await fixture();
  let enter!:()=>void;let release!:(response:Response)=>void;
  const entered=new Promise<void>(resolve=>{enter=resolve;});
  const prepared=new Promise<Response>(resolve=>{release=resolve;});
  const original=globalThis.fetch;let intercepted=0;
  const fetch=jest.spyOn(globalThis,'fetch').mockImplementation((input,init)=>{
    if(String(input)==='https://93.184.216.34/') {intercepted++;enter();return prepared;}
    return original(input,init);
  });
  try {
    const pending=f.client.callTool({name:'webfetch',arguments:{url:'https://93.184.216.34',save_as:'record:///brief.md?card=project'}});
    await entered;
    const cards=f.app.server.runtimeApplication.cardStore;
    cards.openRecord('project','brief.md');
    cards.editRecord('project','brief.md','Intervening real draft');
    release(new Response('Prepared response must not overwrite draft',{headers:{'content-type':'text/plain'}}));
    expect(await pending).toMatchObject({isError:true,structuredContent:{result:{data:{code:'record_open_conflict'}}}});
    expect(intercepted).toBe(1);
    expect(new EventQueryService(f.root).queryExternalToolCalls()).toEqual(expect.arrayContaining([expect.objectContaining({tool:'webfetch',outcome:'denied'})]));
    expect(cards.readRecordCurrent('project','brief.md')).toMatchObject({kind:'found',value:{projection:{draft:{content:'Intervening real draft'}}}});
  } finally {fetch.mockRestore();}
},60_000);

it.each(['writer','lifecycle'] as const)('preserves the shared %s record gate for external authority without changing accepted content',async gate=>{
  const f=await fixture('external',1,config=>{if(gate==='writer')for(const grant of config.agents[config.analyst_agent]!.capabilities.grants)if(grant.tools.some((name)=>['write','edit','webfetch'].includes(name)))for(const resource of grant.resources??[])if(resource.kind==='record')resource.patterns=['review-*.md'];});
  const cards=f.app.server.runtimeApplication.cardStore;
  if(gate==='lifecycle')cards.setStatus('project','cancelled');
  const before=cards.readRecordCurrent('project','brief.md');
  expect(await f.client.callTool({name:'write',arguments:{path:'record:///brief.md?card=project',content:'Must remain denied'}})).toMatchObject({isError:true,structuredContent:{result:{data:{reason:gate==='writer'?'writer_not_authorized':'lifecycle_unsupported'}}}});
  expect(cards.readRecordCurrent('project','brief.md')).toEqual(before);
},60_000);
