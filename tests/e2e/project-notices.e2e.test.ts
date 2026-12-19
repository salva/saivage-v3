import { expect, it } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { App } from '../../src/boot/app.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import { noticeCursorFile } from '../../src/persistence/layout.js';
import { selectProjectNotices } from '../../src/persistence/project-notices.js';
import { cardAgentSessionId } from '../../src/schemas/index.js';
import { CardService } from '../helpers/canonical-project.js';
import {
  appOrigin, closeServer, createServer, initializeProject, listen, offeredToolNames,
  productionTestConfig, readJsonRequest, sendFinalMessage, sendToolCall, startProductionApp,
  waitFor, writeProductionConfig, type ChatCompletionRequest,
} from '../helpers/production-composition-e2e.js';
import { compactWorkGcCard, seedCancelledGcChild } from '../helpers/work-gc-compaction.js';
import { runtimeFailure, workflowResult } from '../helpers/workflow-result.js';

it('publishes without waking work and presents broadcasts and physical-owner losses on separate normal requests across restart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'project-notices-'));
  const token = 'notice-fixture';
  const first = 'Announcement before any work';
  const late = 'Announcement during provider request';
  const requests: ChatCompletionRequest[] = [];
  let app: App | undefined;
  let failure: unknown;
  async function post(path: string, payload: object) {
    const response = await fetch(`${appOrigin(app!)}/api/${path}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(response.status).toBe(200);
    return response;
  }
  async function announce(body: string) {
    expect(await (await post('notices', { body })).json()).toMatchObject({ published: true });
  }
  const provider = createServer(async (req, res) => {
    try {
      const request: ChatCompletionRequest = await readJsonRequest(req);
      requests.push(request);
      if (requests.length <= 3) {
        expect(offeredToolNames(request)).toContain('start_project');
        if (requests.length === 1) await announce(late);
        if (requests.length === 2) sendToolCall(res, 'explicit-reopen', 'reopen_card', { cardId: 'project' });
        else sendFinalMessage(res);
      } else {
        expect(requests).toHaveLength(4);
        expect(offeredToolNames(request)).toContain('activate_card');
        // Hold the first Planner request until ordinary Stop cancels it.
      }
    } catch (error) {
      failure = error;
      res.writeHead(500).end();
    }
  });
  const messages = (index: number) => JSON.stringify(requests[index]!.messages);
  try {
    writeProductionConfig(root, productionTestConfig(await listen(provider)));
    initializeProject(root);
    const cards = new CardService(root);
    const create = (title: string) => cards.create({
      type: 'code', parent: 'project', created_by: 'analyst', title, bootstrap_content: title,
    }).id;
    const inactive = create('Inactive');
    const stopped = create('Stopped');
    cards.setStatus(stopped, 'running');
    cards.stopRunning(stopped);
    const failed = create('Failed');
    cards.setStatus(failed, 'running');
    cards.commitActivationOutcome(failed, {
      status: 'failed', summary: 'failed', result: runtimeFailure('failed'),
    }, new Date().toISOString());
    const cancelled = seedCancelledGcChild(cards);
    compactWorkGcCard(root, cards.workflows);
    cards.setStatus('project', 'running');
    cards.commitActivationOutcome('project', {
      status: 'done', summary: 'done', result: workflowResult('DONE', 'done', {
        node_id: 'plan', executor: { kind: 'agent', agent: 'planner' },
      }),
    }, new Date().toISOString());
    for (const [id, name] of [['project', 'root-loss.txt'], [cancelled, 'cancelled-loss.txt']] as const) {
      const path = join(root, '.saivage/work/cards', id, 'tmp', name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'old');
      utimesSync(path, 1, 1);
    }
    const children = () => [inactive, stopped, failed, cancelled].map(id => cards.read(id));
    const before = children();
    const done = cards.read('project');
    const cancelledSession = cardAgentSessionId('executor', cancelled);
    app = await startProductionApp(root, token);
    const runtime = () => app!.server.runtimeApplication.runtimeApi;
    await announce(first);
    expect(runtime().getStatus().status).toBe('stopped');
    expect(runtime().getRuntimeState()).toBeNull();
    expect(children()).toEqual(before);
    expect(cards.read('project')).toEqual(done);
    expect(requests).toHaveLength(0);

    const collection = await post('runtime/gc-work', { mode: 'delete' });
    expect(JSON.parse((await collection.text()).trim().split('\n').at(-1)!)).toMatchObject({
      type: 'result', response: { disposition: 'completed', result: { deleted_count: 2, deletion_notices: 'published' } },
    });
    expect(cards.read('project')).toEqual(done);
    expect(children()).toEqual(before);
    expect(requests).toHaveLength(0);
    expect(JSON.parse(selectProjectNotices(root, cancelledSession)!.data).rows).toMatchObject([
      { body: first }, { kind: 'work_deleted', examples: ['tmp/cancelled-loss.txt'] },
    ]);

    await (await post('chat', { content: 'Report current status without starting work.' })).json();
    if (failure) throw failure;
    expect(requests).toHaveLength(1);
    expect(messages(0)).toContain(first);
    expect(messages(0)).not.toContain(late);
    expect(cards.read('project')).toEqual(done);
    await app.stop();
    app = undefined;
    app = await startProductionApp(root, token);
    expect(runtime().getStatus().status).toBe('stopped');
    expect(requests).toHaveLength(1);
    await (await post('chat', { content: 'Reopen the completed project without starting it.' })).json();
    if (failure) throw failure;
    expect(requests).toHaveLength(3);
    expect(messages(1)).toContain(late);
    for (const index of [1, 2]) expect(messages(index)).not.toContain(first);
    for (const index of [0, 1, 2]) expect(messages(index)).not.toContain('root-loss.txt');
    expect(cards.read('project')!.lifecycle.status).toBe('changed');
    expect(readConversation(root, 'agent:analyst:global').sourceRows
      .filter(row => row.kind === 'tool_call').map(row => row.tool)).toEqual(['reopen_card']);

    expect((await runtime().startProject()).started).toBe(true);
    await waitFor(() => !!failure || requests.length >= 4, 'first Planner request');
    await runtime().stopProject();
    if (failure) throw failure;
    expect(requests).toHaveLength(4);
    expect(messages(3)).toContain(first);
    expect(messages(3)).toContain(late);
    expect(messages(3)).toContain('tmp/root-loss.txt');
    expect(messages(3)).not.toContain('tmp/cancelled-loss.txt');
    expect(requests.every(request => !JSON.stringify(request.messages).includes('cancelled-loss.txt'))).toBe(true);
    expect(children()).toEqual(before);
    expect(existsSync(noticeCursorFile(root, cancelledSession))).toBe(false);
    expect(readConversation(root, 'agent:planner:project').sourceRows.some(row => row.kind === 'tool_call')).toBe(false);
  } finally {
    await app?.stop();
    await closeServer(provider);
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
