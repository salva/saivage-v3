import { afterEach, describe, expect, it, jest } from '@jest/globals';
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

import type { App } from '../../src/boot/app.js';
import { quoteBashWord } from '../helpers/bash-word.js';
import { fixtureGit } from '../helpers/public-native-project.js';
import { readConversation, readCurrentConversationSegment, readHistoricalConversationSegment, publishCompactedConversationSegment } from '../../src/persistence/conversation-file.js';
import { versionFilename } from '../../src/persistence/canonical-conversation-artifacts.js';
import { deriveRequiredModelFacts, selectConversationProtection } from '../../src/contracts/conversation-validation.js';
import { parseActivationOpenPayload } from '../../src/schemas/index.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import {
  appOrigin, closeServer, createServer, initializeProject, listen, offeredToolNames,
  postStartProject, productionTestConfig, readJsonRequest, sendFinalMessage,
  sendToolCall, startProductionApp, waitFor, writeProductionConfig,
  type ChatCompletionRequest,
} from '../helpers/production-composition-e2e.js';

const TOKEN = 'process-inline-production-e2e-token';
function expectedSettlement(body: ChatCompletionRequest, root: string, session: Parameters<typeof readConversation>[1], id: string, name: string, args: object) {
  const calls = body.messages.filter(message => message.tool_calls?.some(call => (call as { id: string }).id === id));
  const results = body.messages.filter(message => message.role === 'tool' && message.tool_call_id === id);
  expect(calls).toHaveLength(1); expect(results).toHaveLength(1);
  expect(calls[0]).toMatchObject({ role: 'assistant', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  expect(calls[0]!.tool_calls).toHaveLength(1);
  const index = body.messages.indexOf(results[0]!);
  expect(index).toBe(body.messages.indexOf(calls[0]!) + 1);
  const conversation = readConversation(root, session);
  expect(conversation.sourceRows.some(row => row.kind === 'tool_result' && row.tool_call_id === id)).toBe(true);
  expect(body.messages.slice(index + 1)).toEqual([]);
  return results[0]!;
}
const roots: string[] = [];
const apps = new Set<App>();

afterEach(async () => {
  jest.restoreAllMocks(); syncBuiltinESMExports();
  for (const app of [...apps]) await app.stop();
  apps.clear();
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

function toolResult(last: { content: string }): { success: true; data: Record<string, unknown> } {
  const parsed = JSON.parse(last.content) as { success?: boolean; data?: unknown };
  if (parsed.success !== true || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data))
    throw new Error(`Expected a successful object tool result, received ${last.content.slice(0, 500)}.`);
  return parsed as { success: true; data: Record<string, unknown> };
}

async function operatorGet(app: App, path: string): Promise<{ status: number; body: any }> {
  const response = await fetch(`${appOrigin(app)}${path}`, { headers: { authorization: `Bearer ${TOKEN}`, connection: 'close' } });
  return { status: response.status, body: await response.json() };
}

describe('process inline output production composition', () => {
  it('projects real process heads, retains readable retired logs and shares a command checkout with managed edits', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'saivage-process-inline-e2e-'));
    roots.push(parent);
    const executable = join(parent, 'Node 24 \' " $HOME `node`');
    symlinkSync(process.execPath, executable);
    const projectRoot = join(parent, "project ' $HOME");
    const sibling = join(parent, 'sibling');
    const releasePath = join(parent, 'wait-release');
    const origin = join(parent, 'origin');
    mkdirSync(projectRoot);
    mkdirSync(sibling);
    mkdirSync(origin);
    const original = 'export const plan = "original";\n';
    const edited = 'export const plan = "edited";\n';
    const filename = 'where-plan.ts';
    writeFileSync(join(origin, filename), original);
    fixtureGit(origin, 'init', '-b', 'main');
    fixtureGit(origin, 'add', '--', filename);
    fixtureGit(origin, 'commit', '-m', 'Local checkout fixture');
    const originHead = fixtureGit(origin, 'rev-parse', 'HEAD');
    const checkoutFile = 'cardwork:///project/repos/candidate/where-plan.ts';
    const providerRequests: ChatCompletionRequest[] = [];
    const observedPrimaryResults: Record<string, unknown>[] = [];
    let fixtureFailure: Error | null = null;
    let analystCalls = 0;
    let executorCalls = 0;
    let waitProcessId = '';
    let waitStdoutUrl = '';
    let killProcessId = '';
    const emitted = new Map<string, { name: string; args: object }>();

    const provider = createServer(async (request, response) => {
      try {
        if (request.url !== '/v1/chat/completions') throw new Error(`Unexpected provider URL '${request.url}'.`);
        const body = await readJsonRequest(request) as ChatCompletionRequest;
        const call = (id: string, name: string, args: object) => { emitted.set(id, { name, args }); sendToolCall(response, id, name, args); };
        const resultFor = (id: string) => { const expected = emitted.get(id)!; return toolResult(expectedSettlement(body, projectRoot, 'agent:executor:project', id, expected.name, expected.args)); };
        providerRequests.push(body);
        const tools = offeredToolNames(body);
        if (tools.includes('start_project')) {
          analystCalls += 1;
          expect(tools).not.toContain('resolve_workspace_url');
          if (analystCalls === 1) sendToolCall(response, 'analyst-start', 'start_project', {});
          else if (analystCalls === 2) sendFinalMessage(response, 'Project started.');
          else throw new Error(`Unexpected Analyst request ${analystCalls}.`);
          return;
        }
        if (!['run_command', 'wait_process', 'kill_process', 'read', 'edit', 'resolve_workspace_url', 'emit_result'].every(tool => tools.includes(tool)))
          throw new Error(`Unexpected executor tool set: ${tools.join(',')}.`);

        executorCalls += 1;
        if (executorCalls === 1) {
          const script = 'process.stdout.write("short-out");process.stderr.write(Buffer.from([0xf0,0x9f]));';
          call('foreground-mixed', 'run_command', {
            command: `test "$SAIVAGE_CARD_SHELL_ROOT" = "$SAIVAGE_CARD_PUBLIC_ROOT" && test -d "$SAIVAGE_CARD_PUBLIC_ROOT" && test ! -e "$SAIVAGE_CARD_WORK_ROOT/shell" && test ! -L "$SAIVAGE_CARD_WORK_ROOT/shell" && ${quoteBashWord(executable)} -e ${quoteBashWord(script)}`,
            timeout_ms: 2_000,
          });
        } else if (executorCalls === 2) {
          const result = resultFor('foreground-mixed').data;
          observedPrimaryResults.push(result);
          expect(result).toMatchObject({ status: 'exited', stdout: 'short-out', stderr: '', stdout_complete: true, stderr_complete: false });
          expect(result).not.toHaveProperty('stdout_url');
          expect(result).toHaveProperty('stderr_url');
          const script = `const fs=require('node:fs');process.stdout.write("wait-start");const timer=setInterval(()=>{try{fs.accessSync(${JSON.stringify(releasePath)});}catch(error){if(error.code==='ENOENT')return;throw error;}clearInterval(timer);process.stdout.write("-wait-end");},10);`;
          call('background-wait', 'run_command', { command: `timeout --kill-after=1s 10s ${quoteBashWord(executable)} -e ${quoteBashWord(script)}`, wait: false });
        } else if (executorCalls === 3) {
          const result = resultFor('background-wait').data;
          observedPrimaryResults.push(result);
          expect(result.status).toBe('running');
          expect(result).toHaveProperty('stdout_url');
          expect(result).toHaveProperty('stderr_url');
          waitProcessId = String(result.process_id);
          waitStdoutUrl = String(result.stdout_url);
          // Observe through another provider turn beyond the former 150 ms lifetime.
          await new Promise((resolve) => setTimeout(resolve, 750));
          call('background-observe', 'wait_process', { process_id: waitProcessId, timeout_ms: 0 });
        } else if (executorCalls === 4) {
          const result = resultFor('background-observe').data;
          observedPrimaryResults.push(result);
          expect(result.status).toBe('running');
          expect(result).toHaveProperty('stdout_url');
          expect(result).toHaveProperty('stderr_url');
          writeFileSync(releasePath, 'release');
          call('background-terminal-wait', 'wait_process', { process_id: waitProcessId, timeout_ms: 2_000 });
        } else if (executorCalls === 5) {
          const result = resultFor('background-terminal-wait').data;
          observedPrimaryResults.push(result);
          expect(result).toMatchObject({ process_id: waitProcessId, status: 'exited', exit_code: 0, stdout: 'wait-start-wait-end', stdout_complete: true, stderr_complete: true });
          expect(result).not.toHaveProperty('stdout_url');
          expect(result).not.toHaveProperty('stderr_url');
          call('read-retired-log', 'read', { path: waitStdoutUrl });
        } else if (executorCalls === 6) {
          const result = resultFor('read-retired-log').data;
          expect(JSON.stringify(result)).toContain('wait-start-wait-end');
          const script = 'process.stdout.write("kill-start");setInterval(()=>{},1000);';
          call('background-kill', 'run_command', { command: `${quoteBashWord(executable)} -e ${quoteBashWord(script)}`, wait: false });
        } else if (executorCalls === 7) {
          const result = resultFor('background-kill').data;
          observedPrimaryResults.push(result);
          expect(result.status).toBe('running');
          expect(result).toHaveProperty('stdout_url');
          expect(result).toHaveProperty('stderr_url');
          killProcessId = String(result.process_id);
          call('kill-terminal', 'kill_process', { process_id: killProcessId });
        } else if (executorCalls === 8) {
          const result = resultFor('kill-terminal').data;
          observedPrimaryResults.push(result);
          expect(result).toMatchObject({ process_id: killProcessId, status: 'killed', stdout_complete: true, stderr_complete: true });
          expect(result).not.toHaveProperty('stdout_url');
          expect(result).not.toHaveProperty('stderr_url');
          call('outside-project-pwd', 'run_command', { command: 'timeout --kill-after=1s 5s pwd', cwd: sibling, timeout_ms: 10_000 });
        } else if (executorCalls === 9) {
          const result = resultFor('outside-project-pwd').data;
          observedPrimaryResults.push(result);
          expect(result).toMatchObject({ status: 'exited', exit_code: 0, stdout: `${sibling}\n`, stderr: '', stdout_complete: true, stderr_complete: true });
          expect(result).not.toHaveProperty('stdout_url');
          expect(result).not.toHaveProperty('stderr_url');
          call('clone-local', 'run_command', {
            command: `git clone --no-local -- ${quoteBashWord(origin)} "$SAIVAGE_CARD_REPOS_ROOT/candidate"`,
            timeout_ms: 5_000,
          });
        } else if (executorCalls === 10) {
          expect(resultFor('clone-local').data).toMatchObject({ status: 'exited', exit_code: 0 });
          call('read-checkout', 'read', { path: checkoutFile });
        } else if (executorCalls === 11) {
          expect(resultFor('read-checkout').data).toMatchObject({ path: checkoutFile, content: { content: original } });
          call('edit-checkout', 'edit', { path: checkoutFile, old_string: '"original"', new_string: '"edited"' });
        } else if (executorCalls === 12) {
          expect(resultFor('edit-checkout').data).toMatchObject({ path: checkoutFile, replacements: 1 });
          call('read-edited-from-command', 'run_command', {
            command: 'cat "$SAIVAGE_CARD_REPOS_ROOT/candidate/where-plan.ts"',
            timeout_ms: 2_000,
          });
        } else if (executorCalls === 13) {
          expect(resultFor('read-edited-from-command').data).toMatchObject({ status: 'exited', exit_code: 0, stdout: edited });
          call('resolve-checkout', 'resolve_workspace_url', { url: checkoutFile });
        } else if (executorCalls === 14) {
          const { kind, path, directory } = resultFor('resolve-checkout').data;
          if (kind !== 'file' || typeof path !== 'string' || typeof directory !== 'string')
            throw new Error('Expected the resolved checkout file and its parent.');
          const checkout = join(fs.realpathSync(projectRoot), '.saivage', 'work', 'cards', 'project', 'repos', 'candidate');
          expect({ kind, path, directory }).toEqual({ kind: 'file', path: join(checkout, filename), directory: checkout });
          call('read-resolved-checkout', 'run_command', {
            command: `cd -- ${quoteBashWord(directory)} && pwd && cat -- ${quoteBashWord(path)}`,
            timeout_ms: 2_000,
          });
        } else if (executorCalls === 15) {
          const checkout = join(fs.realpathSync(projectRoot), '.saivage', 'work', 'cards', 'project', 'repos', 'candidate');
          expect(resultFor('read-resolved-checkout').data).toMatchObject({
            status: 'exited', exit_code: 0, stdout: `${checkout}\n${edited}`, stdout_complete: true,
          });
          sendToolCall(response, 'root-terminal', 'emit_result', { outcome: 'done', summary: 'Process lifecycle and managed checkout edit verified.' });
        } else throw new Error(`Unexpected executor request ${executorCalls}.`);
      } catch (error) {
        fixtureFailure = error as Error;
        response.statusCode = 500;
        response.end();
      }
    });
    const providerPort = await listen(provider);
    let app: App | null = null;
    try {
      const config = productionTestConfig(providerPort, (value) => {
        value.card_types.project = {
          permitted_child_types: [],
          records: { 'brief.md': { format: 'markdown', schema: 'card-brief.v1', bootstrap: true } },
          workflow: { format_version: 7,
            notification_recipient: 'executor',
            entries: { BACKLOG: { node: 'execute', prompt: { reference: 'correct-execution-result', compactable: true } }, CHANGED: { node: 'execute' }, BLOCKED: { node: 'execute' }, STOPPED: { node: 'execute', prompt: { reference: 'stopped-recovery', compactable: true } } },
            nodes: { execute: { execution: { kind: 'agent', agent: 'executor', prompt: { reference: 'execute', compactable: true }, correction_prompt: { reference: 'correct-execution-result', compactable: true } }, records: {}, edges: { done: { target: { terminal: 'DONE', promote: 'current', export_records: [] } } } } },
          },
        };
      });
      writeProductionConfig(projectRoot, config);
      const promptRoot = resolveSystemTemplate('classic-typed').promptRoot;
      for (const [purpose,reference,sentinel] of [['agents','executor','ROLE'],['process','execute','NODE']]) {
        const directory=join(projectRoot,'.saivage','config','prompts',purpose!,'_shared');
        mkdirSync(directory,{recursive:true});
        writeFileSync(join(directory,`${reference}.md`),`${readFileSync(join(promptRoot,purpose!,'_shared',`${reference}.md`),'utf8')}\n${sentinel}-PUBLIC-SENTINEL token=tok_${sentinel!.toLowerCase()}_private\n`);
      }
      initializeProject(projectRoot);
      app = await startProductionApp(projectRoot, TOKEN);
      apps.add(app);

      const started = await postStartProject(appOrigin(app), TOKEN);
      expect(started.status).toBe(200);
      const cards = app.server.runtimeApplication.cardStore;
      try { await waitFor(() => cards.read('project')?.lifecycle.status === 'done', 'process-backed root completion'); }
      catch (error) {
        throw new Error(`${(error as Error).message}; calls=${JSON.stringify({ analystCalls, executorCalls })}`, { cause: fixtureFailure ?? error });
      }
      if (fixtureFailure) throw fixtureFailure;
      expect(readFileSync(join(origin, filename), 'utf8')).toBe(original);
      expect(fixtureGit(origin, 'rev-parse', 'HEAD')).toBe(originHead);
      expect(fixtureGit(origin, 'status', '--porcelain')).toBe('');

      const durableRows = readConversation(projectRoot, 'agent:executor:project').physicalRows;
      const segment = readCurrentConversationSegment(projectRoot, 'agent:executor:project')!;
      expect(segment.index.format_version).toBe(15);
      expect(segment.genesis.format_version).toBe(15);
      expect(readHistoricalConversationSegment(projectRoot, 'agent:executor:project', 1).rows).toEqual(segment.rows);
      const markers = durableRows.filter(row => row.kind === 'activity' && parseActivationOpenPayload(row.content,row.session_id,row.timestamp));
      expect(markers).toHaveLength(1);
      const marker = markers[0]!;
      const firstRequest = providerRequests.find(request => offeredToolNames(request).includes('emit_result'))!;
      const nodeText = firstRequest.messages.find(message => message.content.startsWith("Current workflow node 'execute':"))!.content;
       expect(parseActivationOpenPayload(marker.content,marker.session_id,marker.timestamp)?.instructions).toMatchObject({
        kind:'prepared',role_text:firstRequest.messages[0]!.content,node:{node_id:'execute',text:nodeText},
      });
      const entryPrompt = durableRows.find(row => row.instruction_origin === 'workflow_prompt')!;
      expect(entryPrompt).toMatchObject({role:'user',kind:'text'});
      expect(durableRows.indexOf(marker)).toBeLessThan(durableRows.indexOf(entryPrompt));
      expect(providerRequests.every(request => !JSON.stringify(request).includes('instruction_origin'))).toBe(true);
      const processResults = durableRows.filter((row) => row.kind === 'tool_result' && ['run_command', 'wait_process', 'kill_process'].includes(row.tool ?? '')).map((row) => JSON.parse(row.content).data as Record<string, unknown>);
      expect(processResults).toHaveLength(10);
      expect(processResults.every(result => !('content_author' in result) && !('author' in result))).toBe(true);
      expect(processResults.every((result) => typeof result.stdout_url === 'string' && typeof result.stderr_url === 'string')).toBe(true);
      expect(processResults[0]).toMatchObject({ stdout: 'short-out', stdout_complete: true, stderr_complete: false });
      const outsideResult = processResults[6]!;
      expect(outsideResult).toMatchObject({ status: 'exited', exit_code: 0, stdout: `${sibling}\n`, stdout_url: `work:///cards/project/processes/${outsideResult.process_id}/stdout.log` });
      expect(readFileSync(join(projectRoot, '.saivage', 'work', 'cards', 'project', 'processes', String(outsideResult.process_id), 'stdout.log'), 'utf8')).toBe(`${sibling}\n`);
      expect(processResults.find((result) => result.process_id === waitProcessId && result.status === 'exited')).toMatchObject({ stdout_url: waitStdoutUrl, stdout: 'wait-start-wait-end' });

      const sessionId = encodeURIComponent('agent:executor:project');
      const projectionReads:string[]=[];
      const observeRead = (path: fs.PathLike | number): void => {
        if(typeof path==='number') return;
        const name=String(path);
        projectionReads.push(name);
        for(const forbidden of ['/diagnostics/','auth-profiles.json','saivage.yaml','/config/prompts/','provider-exchange.jsonl','/private-replay/','/native-fields/'])
          if(name.includes(forbidden)) throw new Error(`Instruction projection attempted forbidden private/current-config read: ${forbidden}`);
      };
      const originalRead=fs.readFileSync;
      const originalOpen=fs.openSync;
      const readSpy=jest.spyOn(fs,'readFileSync').mockImplementation(((path:fs.PathOrFileDescriptor,...args:unknown[])=>{
        observeRead(path); return Reflect.apply(originalRead,fs,[path,...args]);
      }) as typeof fs.readFileSync);
      const openSpy=jest.spyOn(fs,'openSync').mockImplementation((path,flags,...args)=>{
        observeRead(path); return originalOpen(path,flags,...args);
      });
      syncBuiltinESMExports();
      const conversationResponse = await operatorGet(app, `/api/agents/${sessionId}/conversation`);
      expect(conversationResponse.status).toBe(200);
      expect(JSON.stringify(conversationResponse.body)).not.toContain('test-only-provider-key');
      expect(JSON.stringify(conversationResponse.body)).not.toContain(`http://127.0.0.1:${providerPort}`);
      expect(conversationResponse.body.entries.find((row: any) => row.id === entryPrompt.id).instruction_origin).toBe('workflow_prompt');
       expect(JSON.parse(conversationResponse.body.entries.find((row: any) => row.id === marker.id).content).instructions).toMatchObject({
        kind:'prepared',role_text:firstRequest.messages[0]!.content,node:{node_id:'execute',text:nodeText},
      });
      for(const sentinel of ['tok_role_private','tok_node_private']) {
        expect(JSON.stringify(conversationResponse.body)).toContain(sentinel);
        expect(marker.content).toContain(sentinel);
      }
      expect(JSON.stringify(conversationResponse.body)).toContain('ROLE-PUBLIC-SENTINEL');
      expect(JSON.stringify(conversationResponse.body)).toContain('NODE-PUBLIC-SENTINEL');
      const incrementalQuery = new URLSearchParams({segment_id:conversationResponse.body.segment_id,segment_version:String(conversationResponse.body.segment_version),since:marker.id});
      const incremental = await operatorGet(app, `/api/agents/${sessionId}/conversation?${incrementalQuery}`);
      expect(incremental.status).toBe(200);
      expect(incremental.body.entries.some((row: any) => row.id === marker.id)).toBe(false);
      expect(incremental.body.entries.filter((row: any) => row.id === entryPrompt.id)).toEqual([
        conversationResponse.body.entries.find((row: any) => row.id === entryPrompt.id),
      ]);
      const historical = await operatorGet(app, `/api/agents/${sessionId}/conversation/versions/1`);
      expect(historical.status).toBe(200);
      expect(historical.body.entries).toEqual(conversationResponse.body.entries);
      const configuredBefore = await operatorGet(app, `/api/agents/${sessionId}/current-instructions`);
      expect(configuredBefore.status).toBe(200);
      expect(projectionReads.some(path=>path.endsWith('/index.json'))).toBe(true);
      expect(projectionReads.some(path=>path.endsWith('.jsonl'))).toBe(true);
      readSpy.mockRestore(); openSpy.mockRestore(); syncBuiltinESMExports();
      const apiProcessResults = conversationResponse.body.entries.filter((entry: any) => entry.kind === 'tool_result' && ['run_command', 'wait_process', 'kill_process'].includes(entry.tool)).map((entry: any) => JSON.parse(entry.content).data);
      expect(apiProcessResults).toEqual(processResults);
      const processesResponse = await operatorGet(app, '/api/processes');
      expect(processesResponse).toEqual({ status: 200, body: { processes: [] } });
      expect(observedPrimaryResults).toHaveLength(7);
      expect(providerRequests.length).toBe(analystCalls + executorCalls);
      expect({ analystCalls, executorCalls }).toEqual({ analystCalls: 2, executorCalls: 15 });
      apps.delete(app); await app.stop();
      const overrideDirectory = join(projectRoot,'.saivage','config','prompts','agents','_shared');
      mkdirSync(overrideDirectory,{recursive:true});
      writeFileSync(join(overrideDirectory,'executor.md'),`${readFileSync(join(resolveSystemTemplate('classic-typed').promptRoot,'agents','_shared','executor.md'),'utf8')}\nCURRENT-CONFIG-ONLY-SENTINEL\n`);
      app = await startProductionApp(projectRoot,TOKEN); apps.add(app);
      const configuredAfter = await operatorGet(app, `/api/agents/${sessionId}/current-instructions`);
      expect(configuredAfter.status).toBe(200);
      expect(JSON.stringify(configuredAfter.body)).toContain('CURRENT-CONFIG-ONLY-SENTINEL');
      expect(configuredAfter.body).not.toEqual(configuredBefore.body);
      const retained = await operatorGet(app, `/api/agents/${sessionId}/conversation/versions/1`);
      expect(retained).toEqual(historical);
      expect(JSON.stringify(retained.body)).not.toContain('CURRENT-CONFIG-ONLY-SENTINEL');
      expect(providerRequests.length).toBe(analystCalls + executorCalls);
      apps.delete(app); await app.stop(); app = null;
      // The same real specialized process settlements remain strict historical
      // facts after ordinary compaction; record-author metadata changes none of them.
      const session = 'agent:executor:project';
      const source = readConversation(projectRoot, session);
      const rows = readCurrentConversationSegment(projectRoot, session)!.rows;
      const protection = selectConversationProtection({ inherited: [], rows, sourceVersion: 1, cutoffCount: rows.length });
      const facts = deriveRequiredModelFacts({ inherited: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] }, coveredRows: rows, source });
      const entryId = randomUUID();
      publishCompactedConversationSegment({ projectRoot }, session, {
        identity: { genesisId: randomUUID(), entryId, segmentVersion: 2, timestamp: new Date().toISOString(), filename: versionFilename(2, entryId) },
        history: { summaryText: 'Finite process observations retained, no replay.', protectedPrompts: [...protection.protectedPrompts], requiredModelFacts: facts },
        cutoffSourceIndex: rows.length - 1, cutoffMessageId: rows.at(-1)!.id, continuation: { kind: 'between_rounds' },
      });
      expect(readHistoricalConversationSegment(projectRoot, session, 1).rows).toEqual(rows);
      expect(readCurrentConversationSegment(projectRoot, session)!.genesis.format_version).toBe(15);
      expect(readConversation(projectRoot, session).effectiveRequiredModelFacts).toEqual(facts);
    } finally {
      jest.restoreAllMocks(); syncBuiltinESMExports();
      if (app) { apps.delete(app); await app.stop(); }
      await closeServer(provider);
    }
  }, 60_000);
});
