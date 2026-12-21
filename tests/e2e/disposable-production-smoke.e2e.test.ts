import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { EXPECTED_RECOVERY_PRESENTATION } from '../helpers/recovery-presentation.js';
import { MODEL_RECOVERY_NOTICE_TEXT } from '../../src/schemas/index.js';
import { notificationLabel, notificationTextFor } from '../helpers/notification-presentation.js';
import { spawnSync } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';

import { DEFAULT_SAIVAGE_CONFIG } from '../../src/config/system-templates/registry.js';
import { startApp, type App } from '../../src/boot/app.js';
import {
  effectiveSaivageConfigSchema,
  type SaivageConfig,
} from '../../src/schemas/saivage-config.js';
import {
  readConversation,
  readCurrentConversationSegment,
} from '../../src/persistence/conversation-file.js';
import { providerExchangeFile } from '../../src/persistence/layout.js';
import { readCommittedCardCurrent } from '../../src/persistence/card-files.js';
import { parseToolCallMessageForModel } from '../../src/contracts/persisted-tool-call.js';
import type { OutboundHttpEvent, ProviderWait } from '../../src/contracts/index.js';
import { outboundSessionReference } from '../../src/observability/index.js';
import {
  loggedToolCallIdentity,
  loggedToolResultIdentity,
} from '../../src/schemas/message-identity.js';
import { CardService } from '../helpers/canonical-project.js';
import { agentOperatorApiContracts, AgentDetailResponseSchema } from '../../src/contracts/operator-api-agents.js';
import { SyncHub } from '../../src/server/sync-hub.js';

const CLI = join(process.cwd(), 'src', 'cli.ts');
const TSX = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
const TOKEN = 'disposable-e2e-token';
const roots: string[] = [];
const apps = new Set<App>();

type ChatMessage = {
  role: string;
  content: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
};
type ChatRequest = {
  model: string;
  max_tokens: number;
  messages: ChatMessage[];
  tools?: Array<{ function: { name: string } }>;
};

function toolNames(request: ChatRequest): string[] {
  return request.tools?.map((tool) => tool.function.name) ?? [];
}

type SourceRows = ReturnType<typeof readConversation>['sourceRows'];

function canonicalPair(rows: SourceRows, id: string) {
  const calls = rows.filter(row => row.kind === 'tool_call' && row.tool_call_id === id);
  const results = rows.filter(row => row.kind === 'tool_result' && row.tool_call_id === id);
  expect(calls).toHaveLength(1);
  expect(results).toHaveLength(1);
  const call = calls[0]!;
  const result = results[0]!;
  expect(rows.indexOf(result)).toBe(rows.indexOf(call) + 1);
  const identity = loggedToolCallIdentity(call)!;
  expect(loggedToolResultIdentity(result)).toEqual(identity);
  const parsed = parseToolCallMessageForModel(JSON.parse(call.content));
  expect(parsed.id).toBe(id);
  expect(result.tool).toBe(parsed.name);
  return { call, result, identity, name: parsed.name, arguments: parsed.arguments };
}

function isSummaryRequest(body: ChatRequest): boolean {
  return body.model === 'analyst-model' && toolNames(body).length === 0 && body.max_tokens === 2_000;
}

function newSummarySource(body: ChatRequest) {
  return body.messages.slice(1).flatMap((message, index) => {
    const header = /^\[order (\d+)\/(\d+)\] \[kind=new_source source=(\S+) source_kind=(\S+) range=0:(\d+) total_bytes=(\d+) omitted_source_bytes=0\]\n/u.exec(message.content);
    if (!header) {
      if (/^\[order \d+\/\d+\] \[kind=new_source\b/u.test(message.content))
        throw new Error('Expected complete summary source material.');
      return [];
    }
    const [, order, total, source, kind, end, size] = header;
    const content = message.content.slice(header[0].length);
    expect(Number(order)).toBe(index + 1);
    expect(Number(total)).toBe(body.messages.length - 1);
    expect(end).toBe(size);
    expect(Buffer.byteLength(content)).toBe(Number(size));
    return [{ source: source!, kind: kind!, body: content }];
  });
}

function sourceComponents(pair: ReturnType<typeof canonicalPair>) {
  const id = `${pair.identity.source_input_id}:${pair.identity.tool_call_id}`;
  return [
    { source: `${id}:arguments`, kind: `tool_arguments:${pair.name}`, body: pair.arguments },
    { source: `${id}:result`, kind: `tool_result:${pair.name}`, body: pair.result.content },
  ];
}

function inheritedHistory(body: ChatRequest) {
  return body.messages
    .filter(message => /^\[order \d+\/\d+\] \[kind=inherited_history\]\n/u.test(message.content))
    .map(message => message.content.slice(message.content.indexOf('\n') + 1));
}

function expectSummaryMarker(body: ChatRequest, summary: string) {
  expect(body.messages.filter(message => message.role === 'system' &&
    message.content.startsWith('Historical summary (') && message.content.endsWith(`\n${summary}`))).toHaveLength(1);
}

const configured = new Map([
  ['text', 'workflow:text'], ['model_repair', 'workflow:repair'], ['record_prompt', 'workflow:record'],
]);

function expectedDirectKind(row: SourceRows[number]) {
  return row.instruction_origin === 'workflow_prompt' ? configured.get(row.kind) : 'message:direct';
}

function expectAnalystIngress(rows: SourceRows, parts: ReturnType<typeof newSummarySource>, texts: string[], count: number) {
  expect(texts).toHaveLength(count);
  const ingress = rows.filter(row => row.kind === 'text' && row.role === 'user');
  expect(ingress.map(row => row.content)).toEqual(texts);
  for (const row of ingress) expect(row.instruction_origin).toBeUndefined();
  expect(parts.filter(part => ingress.some(row => row.id === part.source))).toEqual(
    ingress.map(row => ({ source: row.id, kind: 'message:direct', body: row.content })),
  );
}

function expectSessionSummary(body: ChatRequest, rows: SourceRows, ids: readonly string[]) {
  const sources = newSummarySource(body);
  expect(inheritedHistory(body)).toEqual([]);
  const pairs = ids.map(id => canonicalPair(rows, id));
  expect(sources.filter(part => part.kind.startsWith('tool_'))).toEqual(pairs.flatMap(sourceComponents));
  for (const part of sources.filter(part => !part.kind.startsWith('tool_'))) {
    const row = rows.find(row => row.id === part.source);
    if (!row) throw new Error('Summary source did not belong to the expected session.');
    if (row.kind === 'model_recovered') {
      expect(part.kind).toBe('message:recovery_notice');
      expect(row.content).toBe(MODEL_RECOVERY_NOTICE_TEXT);
      expect(part.body).toBe(EXPECTED_RECOVERY_PRESENTATION);
    } else {
      expect(part.kind).toBe(expectedDirectKind(row));
      expect(part.body === row.content).toBe(true);
    }
  }
  return { sources, pairs };
}

function expectedSettlement(body: ChatRequest, root: string, session: Parameters<typeof readConversation>[1], id: string, name: string, args: object) {
  const calls = body.messages.filter(message => message.tool_calls?.some(call => call.id === id));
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

function toolCall(response: ServerResponse, id: number, name: string, args: object): void {
  response.setHeader('content-type', 'application/json');
  response.end(
    JSON.stringify({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [
              {
                id: `call-${id}`,
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          finish_reason: 'tool_calls',
        },
      ],
    }),
  );
}

function finalMessage(response: ServerResponse, content = 'done'): void {
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
}

async function requestBody(request: IncomingMessage): Promise<ChatRequest> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatRequest;
}

async function listen(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve, reject) =>
    server.listen(0, '127.0.0.1', resolve).once('error', reject),
  );
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('Test server did not bind a TCP port.');
  return address.port;
}

async function unusedPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

function runCli(root: string, command: 'init' | 'reset'): string {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent' };
  delete env.SAIVAGE_API_TOKEN;
  const result = spawnSync(process.execPath, [TSX, CLI, command], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  if (result.status !== 0)
    throw new Error(`${command} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function testConfig(
  providerPort: number,
  appPort: number,
  analystWindow: number,
  plannerWindow?: number,
): SaivageConfig {
  const config = effectiveSaivageConfigSchema.parse(structuredClone(DEFAULT_SAIVAGE_CONFIG));
  for (const agent of Object.values(config.agents))
    agent.capabilities.grants = agent.capabilities.grants.map((grant) => ({ ...grant, tools: grant.tools.filter((tool) => tool !== 'view_image') })).filter((grant) => grant.tools.length > 0); // scripted Chat fixture
  config.server = { host: '127.0.0.1', port: appPort };
  config.models = {
    routes: {
      analyst: { candidates: ['analyst-model'], temperature: 0.2, max_tokens: 512 },
      oversight: { candidates: ['oversight-model'], temperature: 0.2, max_tokens: 512 },
      planner: { candidates: ['planner-model'], temperature: 0.2, max_tokens: 512 },
      reviewer: { candidates: ['reviewer-model'], temperature: 0.2, max_tokens: 512 },
      executor: { candidates: ['executor-model'], temperature: 0.2, max_tokens: 512 },
    },
    profiles: {},
    equivalents: [],
    failover: {},
  };
  config.providers = {
    fake: {
      models: [
        'analyst-model',
        'oversight-model',
        'planner-model',
        'reviewer-model',
        'executor-model',
      ],
      apiKey: 'test-only',
      baseUrl: `http://127.0.0.1:${providerPort}`,
      capabilities: { contextWindowTokens: 25_000, maxOutputTokens: 16_384 },
      modelCapabilities: {
        'analyst-model': { contextWindowTokens: analystWindow },
        ...(plannerWindow === undefined ? {} : { 'planner-model': { contextWindowTokens: plannerWindow } }),
      },
    },
  };
  config.compaction = {
    ...config.compaction,
    context_utilization_fraction: 0.8,
    summarizer_candidate: { provider: 'fake', account: null, model: 'analyst-model' },
  };
  for (const grant of config.agents.reviewer!.capabilities.grants) if (grant.tools.some((name) => ['write', 'edit', 'webfetch'].includes(name))) grant.resources!.push({ kind: 'record', scopes: ['self'], patterns: ['status.md'] });
  config.card_types.code = {
    permitted_child_types: [],
    records: {
      'brief.md': { format: 'markdown', schema: 'card-brief.v1', bootstrap: true },
      'status.md': { format: 'markdown', schema: 'work-status.v1', bootstrap: false },
      'review.md': { format: 'markdown', schema: 'work-review.v1', bootstrap: false },
    },
    workflow: { format_version: 7,
      notification_recipient: 'executor',
      entries: {
        BACKLOG: { node: 'execute' },
        CHANGED: { node: 'execute' },
        BLOCKED: { node: 'execute' },
        STOPPED: { node: 'execute', prompt: { reference: 'stopped-recovery', compactable: true } },
      },
      nodes: {
        execute: {
          execution: { kind: 'agent', agent: 'executor',
          prompt: { reference: 'execute', compactable: true },
          correction_prompt: { reference: 'correct-execution-result', compactable: true } },
          records: { 'status.md': { mode: 'continue', gate: 'updated' } },
          edges: {
            verify: {
              target: { node: 'verify' },
              prompt: { reference: 'execute-to-verify', compactable: true },
            },
          },
        },
        verify: {
          execution: { kind: 'agent', agent: 'reviewer',
          prompt: { reference: 'verify', compactable: true },
          correction_prompt: { reference: 'correct-verify-result', compactable: true } },
          records: {
            'status.md': { mode: 'continue', gate: 'exists' },
            'review.md': { mode: 'clean', gate: 'updated' },
          },
          edges: {
            approved: {
              target: {
                terminal: 'DONE',
                promote: { latest_node: 'execute' },
                export_records: ['status.md', 'review.md'],
              },
              pending_notifications: {
                node: 'execute',
                prompt: { reference: 'review-notifications-to-execute', compactable: true },
              },
            },
          },
        },
      },
    },
  };
  return config;
}

function writeCustomPrompts(root: string): void {
  const directory = join(root, '.saivage', 'config', 'prompts', 'process', 'code');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'execute-to-verify.md'),
    'Execution accepted. Verify the closed status record.',
  );
  writeFileSync(
    join(directory, 'verify.md'),
    'Verify the completed work and publish review evidence.',
  );
  writeFileSync(
    join(directory, 'correct-verify-result.md'),
    'Correct the result and satisfy the declared record contract.',
  );
  writeFileSync(
    join(directory, 'review-notifications-to-execute.md'),
    'Accepted review remains evidence. Reconsider the newly delivered context, update the work when warranted, and repeat verification before completion.',
  );
}

async function start(root: string): Promise<App> {
  const app = await startApp({
    projectRoot: root,
    createRuntime: false,
    env: { ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'error', SAIVAGE_API_TOKEN: TOKEN },
  });
  apps.add(app);
  return app;
}

async function stop(app: App): Promise<void> {
  apps.delete(app);
  await app.stop();
}

function checkedProvider(
  handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
) {
  const chatFailure = new AbortController();
  let firstFailure: { error: unknown } | undefined;
  const server = createServer((request, response) => {
    void handler(request, response).catch((error: unknown) => {
      firstFailure ??= { error };
      if (!response.writableEnded && !response.destroyed) {
        if (response.headersSent) {
          response.destroy();
        } else {
          // An HTTP 5xx enters provider recovery and can outlast the test.
          response.statusCode = 400;
          response.end();
        }
      }
      chatFailure.abort();
    });
  });
  return {
    server,
    async chat(app: App, content: string) {
      const response = await api(app, '/api/chat', {
        method: 'POST',
        body: JSON.stringify({ content }),
        signal: chatFailure.signal,
      });
      if (response.status !== 200)
        throw new Error(`Analyst chat failed (HTTP ${response.status}).`);
      return response.body;
    },
    async close(app: App | null): Promise<void> {
      try {
        try {
          if (app) await stop(app);
        } finally {
          await new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
            // A failed fixture must not leave the first assertion waiting on a held socket.
            if (firstFailure) server.closeAllConnections();
          });
        }
      } finally {
        if (firstFailure) throw firstFailure.error;
      }
    },
  };
}

function origin(app: App): string {
  return `http://127.0.0.1:${app.environment.server.port}`;
}

async function api(
  app: App,
  path: string,
  init: RequestInit = {},
  authenticated = true,
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${origin(app)}${path}`, {
    ...init,
    headers: {
      connection: 'close',
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(authenticated ? { authorization: `Bearer ${TOKEN}` } : {}),
      ...init.headers,
    },
  });
  return { status: response.status, body: await response.json() };
}

async function chat(app: App, content: string): Promise<any> {
  const response = await api(app, '/api/chat', {
    method: 'POST',
    body: JSON.stringify({ content }),
  });
  if (response.status !== 200) {
    const errors = await api(app, '/api/debug/errors');
    throw new Error(
      `Analyst chat failed (${response.status}): ${JSON.stringify(response.body)} errors=${JSON.stringify(errors.body)}`,
    );
  }
  return response.body;
}

async function waitUntil(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function agentDetail(app: App, sessionId: string) {
  const detail = await api(app, `/api/agents/${encodeURIComponent(sessionId)}`);
  expect(detail.status).toBe(200);
  const body = AgentDetailResponseSchema.parse(detail.body);
  expect(body.session.id).toBe(sessionId);
  return body;
}

async function currentAgentConversation(app: App, sessionId: string) {
  const current = await api(app, `/api/agents/${encodeURIComponent(sessionId)}/conversation`);
  expect(current.status).toBe(200);
  const body = agentOperatorApiContracts['agents.conversation'].success.parse(current.body);
  expect(body.session_id).toBe(sessionId);
  return body;
}

async function observedProviderWait(app: App, sessionId: string) {
  const until = Date.now() + 5_000;
  for (;;) {
    const detail = await agentDetail(app, sessionId);
    if (detail.provider_wait !== null) return { ...detail, provider_wait: detail.provider_wait };
    if (Date.now() >= until) throw new Error(`No provider wait observed for ${sessionId}.`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

afterEach(async () => {
  for (const app of [...apps]) await stop(app);
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('disposable production-composition smoke', () => {
  it('keeps real overloaded tool continuation outstanding through Pause then Stop without tool replay', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-overload-e2e-'));
    roots.push(root);
    const appPort = await unusedPort();
    let app: App | null = null;
    const plannerBodies: string[] = [];
    let analystCalls = 0;
    const write = { path: 'overload-once.txt', content: 'one known effect' };
    const provider = checkedProvider(async (request, response) => {
      const body = await requestBody(request);
      if (body.model === 'analyst-model') {
        expect(toolNames(body)).toContain('start_project');
        analystCalls++;
        if (analystCalls === 1) {
          expect(body.messages.at(-1)?.role).toBe('user');
          toolCall(response, 1, 'start_project', {});
        } else {
          expect(analystCalls).toBe(2);
          expectedSettlement(body, root, 'agent:analyst:global', 'call-1', 'start_project', {});
          finalMessage(response);
        }
      } else {
        expect(body.model).toBe('planner-model');
        expect(toolNames(body)).toEqual(expect.arrayContaining(['activate_card', 'write']));
        plannerBodies.push(JSON.stringify(body));
        if (plannerBodies.length === 1)
          toolCall(response, 101, 'write', write);
        else {
          expectedSettlement(body, root, 'agent:planner:project', 'call-101', 'write', write);
          response.statusCode = 503;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ error: { code: 'server_is_overloaded' } }));
        }
      }
    });
    const providerPort = await listen(provider.server);
    try {
      runCli(root, 'init');
      writeFileSync(
        join(root, '.saivage', 'saivage.yaml'),
        stringify(testConfig(providerPort, appPort, 100_000, 100_000)),
      );
      writeCustomPrompts(root);
      app = await start(root);
      await provider.chat(app, 'Start project work.');
      expect(analystCalls).toBe(2);
      await waitUntil(() => plannerBodies.length === 2, 'first overload');
      await new Promise((resolve) => setTimeout(resolve, 50));
      const providers = await api(app, '/api/providers');
      expect(providers.status).toBe(200);
      expect(JSON.stringify(providers.body)).toContain('server_overloaded');
      expect(JSON.stringify(providers.body)).toContain('COOLING');
      const agents = await api(app, '/api/agents');
      expect(agents.status).toBe(200);
      expect(
        agents.body.sessions.find(
          (session: { id: string }) => session.id === 'agent:planner:project',
        ),
      ).toMatchObject({ status: 'active', activity: 'busy', compaction: null });
      expect((await api(app, '/api/runtime/pause', { method: 'POST' })).status).toBe(200);
      expect((await api(app, '/api/runtime/status')).body.runtime).toBe('pausing');
      expect(app.server.runtimeApplication.cardStore.read('project')!.lifecycle.status).toBe(
        'running',
      );
      const rows = () => readConversation(root, 'agent:planner:project').sourceRows;
      expect(rows().filter((row) => row.kind === 'model_issue')).toHaveLength(0);
      expect(
        rows().filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-101'),
      ).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 30_100));
      await waitUntil(() => plannerBodies.length === 3, 'retry while Pause pending');
      expect(plannerBodies[2]).toBe(plannerBodies[1]);
      expect((await api(app, '/api/runtime/status')).body.runtime).toBe('pausing');
      expect((await api(app, '/api/runtime/stop-project', { method: 'POST' })).status).toBe(200);
      expect(app.server.runtimeApplication.runtimeApi.getStatus().status).toBe('stopped');
      expect(
        rows().filter((row) => row.kind === 'tool_call' && row.tool_call_id === 'call-101'),
      ).toHaveLength(1);
      expect(
        rows().filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-101'),
      ).toHaveLength(1);
      expect(JSON.parse(canonicalPair(rows(), 'call-101').result.content)).toMatchObject({ success: true });
      expect(readFileSync(join(root, 'overload-once.txt'), 'utf8')).toBe('one known effect');
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(plannerBodies).toHaveLength(3);
    } finally {
      await provider.close(app);
    }
  }, 60_000);

  it.each(['stop', 'wake', 'close'] as const)('observes real card provider sleep through production %s', async (transition) => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-provider-wait-e2e-'));
    roots.push(root);
    const appPort = await unusedPort();
    const planner = 'agent:planner:project';
    const analyst = 'agent:analyst:global';
    const plannerResponses: ServerResponse[] = [];
    let analystCalls = 0;
    let independentTurn: ReturnType<typeof chat> | undefined;
    let app: App | null = null;
    const provider = checkedProvider(async (request, response) => {
      const body = await requestBody(request);
      if (body.model === 'analyst-model') {
        expect(toolNames(body)).toContain('start_project');
        if (++analystCalls === 1) toolCall(response, 1, 'start_project', {});
        else if (analystCalls === 2) {
          expectedSettlement(body, root, 'agent:analyst:global', 'call-1', 'start_project', {});
          finalMessage(response);
        } else {
          expect(transition).not.toBe('wake');
          if (analystCalls === 3) {
            response.writeHead(503, { 'content-type': 'application/json' });
            response.end('{}');
          } else {
            expect(analystCalls).toBe(4);
            finalMessage(response);
          }
        }
      } else {
        expect(body.model).toBe('planner-model');
        expect(toolNames(body)).toContain('activate_card');
        plannerResponses.push(response);
      }
    });
    const providerPort = await listen(provider.server);
    const originalMembership = SyncHub.prototype.agentMembershipChanged;
    const membership = jest.spyOn(SyncHub.prototype, 'agentMembershipChanged');
    const runtime = jest.spyOn(SyncHub.prototype, 'runtimeChanged');
    try {
      runCli(root, 'init');
      writeFileSync(join(root, '.saivage', 'saivage.yaml'), stringify(testConfig(providerPort, appPort, 100_000, 100_000)));
      writeCustomPrompts(root);
      app = await start(root);
      await provider.chat(app, 'Start project work.');
      await waitUntil(() => plannerResponses.length === 1, 'initial Planner provider send');
      expect((await agentDetail(app, planner)).provider_wait).toBeNull();
      membership.mockClear();
      runtime.mockClear();
      const first = plannerResponses[0]!;
      first.writeHead(503, { 'content-type': 'application/json' });
      first.end(transition === 'wake' ? JSON.stringify({ error: { code: 'server_is_overloaded' } }) : '{}');
      const asleep = await observedProviderWait(app, planner);
      expect(asleep.provider_wait).toMatchObject({
        purpose: 'primary', reason: transition === 'wake' ? 'overload' : 'outage',
        outage: {
          attempts: 1, elapsed_ms: expect.any(Number), eligible_at: asleep.provider_wait.reevaluate_at,
          last_failure: transition === 'wake' ? 'server_overloaded' : 'temporary_service',
        },
      });
      const reevaluation = Date.parse(asleep.provider_wait.reevaluate_at);
      expect(reevaluation).toBeGreaterThan(Date.now());
      expect(reevaluation - Date.now()).toBeLessThanOrEqual(30_000);
      expect(plannerResponses).toHaveLength(1);
      expect(membership.mock.calls).toEqual([[{ scope: 'card', cardId: 'project' }]]);
      expect(runtime).not.toHaveBeenCalled();

      membership.mockClear();
      runtime.mockClear();
      if (transition !== 'wake') {
        independentTurn = provider.chat(app, 'Continue this independent conversation.');
        void independentTurn.catch(() => undefined);
        const independent = await observedProviderWait(app, analyst);
        expect(independent.provider_wait).toMatchObject({
          purpose: 'primary', reason: 'outage',
          outage: { attempts: 1, elapsed_ms: expect.any(Number), last_failure: 'temporary_service', eligible_at: independent.provider_wait.reevaluate_at },
        });
        expect((await api(app, '/api/runtime/pause', { method: 'POST' })).status).toBe(200);
        expect((await api(app, '/api/runtime/status')).body.runtime).toBe('pausing');
        expect((await agentDetail(app, planner)).provider_wait).toEqual(asleep.provider_wait);
        expect(plannerResponses).toHaveLength(1);
        expect(Date.now()).toBeLessThan(reevaluation);
        const stopped = await api(app, '/api/runtime/stop-project', { method: 'POST' });
        expect(stopped.status).toBe(200);
        expect(stopped.body).toMatchObject({ status: 'stopped', contained: true });
        expect(Date.now()).toBeLessThan(reevaluation);
        expect(await agentDetail(app, planner)).toMatchObject({
          session: { status: 'inactive', activity: 'idle' },
          provider_wait: null,
        });
        expect((await agentDetail(app, analyst)).provider_wait).toEqual(independent.provider_wait);
        expect(analystCalls).toBe(3);
        expect(runtime).toHaveBeenCalled();
        if (transition === 'close') {
          const closing = app;
          app = null;
          await stop(closing);
          await expect(independentTurn).rejects.toThrow();
          expect(Date.now()).toBeLessThan(reevaluation);
          expect(analystCalls).toBe(3);
          expect(plannerResponses).toHaveLength(1);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, reevaluation - Date.now() + 100));
        expect(plannerResponses).toHaveLength(1);
        await independentTurn;
        expect(analystCalls).toBe(4);
        expect((await agentDetail(app, analyst)).provider_wait).toBeNull();
      } else {
        // A timer can wake before eligibility. Pair each short re-entry and clear
        // with its own scheduler sleep; detail polling alone can miss both edges.
        const { runtimeApplication, fastify } = app.server;
        const samples: (ProviderWait | null | undefined)[] = [];
        const info = jest.spyOn(fastify.log, 'info');
        try {
          membership.mockImplementation(function (this: SyncHub, ...args) {
            samples.push(runtimeApplication.captureExecutingLlmSnapshots().get(planner)?.providerWait);
            originalMembership.apply(this, args);
          });
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, reevaluation - Date.now())));
          await waitUntil(() => plannerResponses.length === 2, 'resumed Planner send with response held');
          expect(await agentDetail(app, planner)).toMatchObject({
            session: { status: 'active', activity: 'busy' },
            provider_wait: null,
          });
          expect(plannerResponses.length).toBe(2);
          expect(plannerResponses[1]!.writableEnded).toBe(false);
          expect(plannerResponses[1]!.destroyed).toBe(false);
          expect(runtime.mock.calls.length).toBe(0);

          type WakeEvent =
            | { args: Parameters<SyncHub['agentMembershipChanged']>; wait: ProviderWait | null | undefined }
            | { event: 'outbound_http_retry_wait' | 'outbound_http_dispatch'; attempt_index: number | undefined };
          const trace: { order: number; value: WakeEvent }[] = membership.mock.calls.map((args, index) => ({
            order: membership.mock.invocationCallOrder[index]!,
            value: { args, wait: samples[index] },
          }));
          const hint = (wait: ProviderWait | null): WakeEvent => ({ args: [{ scope: 'card', cardId: 'project' }], wait });
          const expected: WakeEvent[] = [hint(null)];
          const session = outboundSessionReference(planner);
          const due = asleep.provider_wait.reevaluate_at;
          for (const [index, call] of info.mock.calls.entries()) {
            const record = call[0] as OutboundHttpEvent | undefined;
            if (record?.event !== 'outbound_http_retry_wait' && record?.event !== 'outbound_http_dispatch') continue;
            const { event, service, purpose, source_session, invocation_session, source_card, attempt_index } = record;
            expect({ service, purpose, source_session, invocation_session, source_card }).toStrictEqual({
              service: 'provider', purpose: 'primary', source_session: session, invocation_session: session, source_card: 'project',
            });
            trace.push({ order: info.mock.invocationCallOrder[index]!, value: { event, attempt_index } });
            if (record.event === 'outbound_http_retry_wait') {
              const { delay_ms, retry_reason, outage_attempts, outage_elapsed_ms, outage_last_failure, outage_eligible_at } = record;
              expect(delay_ms).toBeGreaterThan(0);
              expect(outage_elapsed_ms).toBeGreaterThanOrEqual(0);
              expect({ retry_reason, outage_attempts, outage_last_failure, outage_eligible_at }).toStrictEqual({
                retry_reason: 'overload', outage_attempts: 1, outage_last_failure: 'server_overloaded', outage_eligible_at: due,
              });
              expected.push({ event: 'outbound_http_retry_wait', attempt_index: 0 }, hint({
                purpose: 'primary', reason: 'overload', reevaluateAt: due,
                outage: { attempts: 1, elapsedMs: outage_elapsed_ms!, lastFailure: 'server_overloaded', eligibleAt: due },
              }), hint(null));
            }
          }
          expected.push({ event: 'outbound_http_dispatch', attempt_index: 1 });
          expect(trace.sort((a, b) => a.order - b.order).map(({ value }) => value)).toStrictEqual(expected);
        } finally {
          info.mockRestore();
          membership.mockImplementation(originalMembership);
        }
        expect((await api(app, '/api/runtime/stop-project', { method: 'POST' })).status).toBe(200);
        expect(plannerResponses.length).toBe(2);
      }
    } finally {
      membership.mockRestore();
      runtime.mockRestore();
      try {
        await provider.close(app);
      } finally {
        await independentTurn?.catch(() => undefined);
      }
    }
  }, 65_000);

  it('rejects an unconfigured Planner public notification without enqueue or root replacement', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-self-notice-e2e-'));
    roots.push(root);
    const appPort = await unusedPort();
    let app: App | null = null;
    let plannerCalls = 0;
    let analystCalls = 0;
    const selfCorrection = {
      card_id: 'project', kind: 'correction', body: 'planner self correction', urgency: 'urgent',
    };
    const provider = checkedProvider(async (request, response) => {
      if (request.url !== '/v1/chat/completions') {
        response.statusCode = 404;
        response.end();
        return;
      }
      const body = await requestBody(request);
      if (body.model === 'analyst-model') {
        expect(toolNames(body)).toContain('start_project');
        analystCalls++;
        if (analystCalls === 1) {
          expect(body.messages.at(-1)?.role).toBe('user');
          toolCall(response, 1, 'start_project', {});
        } else {
          expect(analystCalls).toBe(2);
          const result = expectedSettlement(body, root, 'agent:analyst:global', 'call-1', 'start_project', {});
          expect(JSON.parse(result.content).success).toBe(true);
          finalMessage(response);
        }
      } else if (body.model === 'planner-model') {
        expect(toolNames(body)).toContain('activate_card');
        expect(toolNames(body)).not.toContain('queue_notification');
        plannerCalls++;
        if (plannerCalls === 1) {
          toolCall(response, 101, 'queue_notification', selfCorrection);
          return;
        }
        expect(plannerCalls).toBe(2);
        const result = expectedSettlement(body, root, 'agent:planner:project', 'call-101', 'queue_notification', selfCorrection);
        expect(JSON.parse(result.content).success).toBe(false);
        // Keep the failed-tool continuation open until the test stops the project.
      } else throw new Error('Unexpected request in the unconfigured Planner fixture.');
    });
    const providerPort = await listen(provider.server);
    try {
      runCli(root, 'init');
      // The unsupported receipt must reach an ordinary Planner continuation.
      writeFileSync(
        join(root, '.saivage', 'saivage.yaml'),
        stringify(testConfig(providerPort, appPort, 100_000, 27_000)),
      );
      writeCustomPrompts(root);
      app = await start(root);
      expect((await provider.chat(app, 'Start project work.')).toolInvocations[0].result).toMatchObject({
        success: true,
      });
      expect(analystCalls).toBe(2);
      await waitUntil(() => plannerCalls === 2, 'ordinary failed-tool continuation');
      const rows = readConversation(root, 'agent:planner:project').sourceRows;
      const { result } = canonicalPair(rows, 'call-101');
      expect(JSON.parse(result.content)).toMatchObject({
        success: false,
        error: expect.stringContaining('Unsupported planner tool call'),
      });
      expect(
        app.server.runtimeApplication.cardStore.read('project')?.pending_notifications,
      ).toHaveLength(0);
      expect(
        rows.filter(
          (row) => row.kind === 'activity' && JSON.parse(row.content).event === 'activation_open',
        ),
      ).toHaveLength(1);
      const versions = app.server.runtimeApplication.cardStore.listCardVersions('project');
      if (versions.kind !== 'found') throw new Error('Missing root versions.');
      expect(
        versions.value
          .map((version) => version.change?.change_reason)
          .filter(
            (reason) => reason === 'recovery stopped lifecycle' || reason === 'STOPPED activation',
          ),
      ).toEqual([]);
      expect((await api(app, '/api/runtime/stop-project', { method: 'POST' })).status).toBe(200);
    } finally {
      await provider.close(app);
    }
  }, 60000);

  it.each([true, false])(
    'routes a queued inactive branch by parent judgment (willing=%s)',
    async (willing) => {
      const root = mkdtempSync(join(tmpdir(), 'saivage-inactive-notice-e2e-'));
      roots.push(root);
      const appPort = await unusedPort();
      let app: App | null = null;
      let plannerCalls = 0;
      let executorCalls = 0;
      let rootInput = '';
      let goalInput = '';
      let leafInput = '';
      const analystTools = [
        {
          name: 'create_card',
          args: {
            type: 'goal',
            parent: 'project',
            title: 'Inactive goal',
            bootstrap_content: 'Brief',
          },
        },
        {
          name: 'create_card',
          args: {
            type: 'code',
            parent: 'card-a',
            title: 'Inactive leaf',
            bootstrap_content: 'Brief',
          },
        },
        {
          name: 'queue_notification',
          args: {
            card_id: 'card-a-a',
            kind: 'correction',
            body: 'queued inactive leaf',
            urgency: 'urgent',
          },
        },
        { name: 'start_project', args: {} },
      ];
      // Ingress owns the action/final phases; compaction may remove the wire tool tail.
      let activeTurn: {
        action: (typeof analystTools)[number];
        id: number;
        phase: 'action' | 'final' | 'complete';
      } | null = null;
      let summaryCalls = 0;
      let postSummaryFinalWithoutToolTail = false;
      const ingress: string[] = [];
      const analystChat = async (app: App, content: string, actionIndex: number) => {
        expect(activeTurn).toBeNull();
        ingress.push(content);
        const turn = {
          action: analystTools[actionIndex]!,
          id: actionIndex + 1,
          phase: 'action' as 'action' | 'final' | 'complete',
        };
        activeTurn = turn;
        const result = await provider.chat(app, content);
        expect(result.toolInvocations).toHaveLength(1);
        expect(result.toolInvocations[0].tool).toBe(turn.action.name);
        expect(result.toolInvocations[0].params).toEqual(turn.action.args);
        expect(turn.phase).toBe('complete');
        activeTurn = null;
        return result;
      };
      const provider = checkedProvider(async (request, response) => {
        if (request.url !== '/v1/chat/completions') {
          response.statusCode = 404;
          response.end();
          return;
        }
        const body = await requestBody(request);
        if (isSummaryRequest(body)) {
          // Transport scaffolding only, not a claim of historical fidelity.
          expect(activeTurn).toMatchObject({ id: 2, phase: 'final' });
          const rows = readConversation(root, 'agent:analyst:global').sourceRows;
          const { sources } = expectSessionSummary(body, rows, ['call-1', 'call-2']);
          expectAnalystIngress(rows, sources, ingress, 2);
          expect(++summaryCalls).toBe(1);
          finalMessage(response, 'Synthetic fixture summary.');
          return;
        }
        if (body.model === 'analyst-model' && toolNames(body).includes('show_config')) {
          if (!activeTurn || activeTurn.phase === 'complete')
            throw new Error('Unexpected Analyst call.');
          if (activeTurn.phase === 'final') {
            if (activeTurn.id === 2) {
              expect(summaryCalls).toBe(1);
              expectSummaryMarker(body, 'Synthetic fixture summary.');
              expect(body.messages.some(message =>
                message.tool_call_id === 'call-2' || message.tool_calls?.some(call => call.id === 'call-2'))).toBe(false);
              expect(body.messages.at(-1)?.role).not.toBe('tool');
              postSummaryFinalWithoutToolTail = true;
            } else {
              expectedSettlement(body, root, 'agent:analyst:global', `call-${activeTurn.id}`, activeTurn.action.name, activeTurn.action.args);
            }
            activeTurn.phase = 'complete';
            finalMessage(response);
            return;
          }
          expect(body.messages.at(-1)?.role).toBe('user');
          activeTurn.phase = 'final';
          toolCall(response, activeTurn.id, activeTurn.action.name, activeTurn.action.args);
        } else if (body.model === 'planner-model') {
          expect(toolNames(body)).toContain('activate_card');
          plannerCalls++;
          if (plannerCalls === 1) {
            rootInput = JSON.stringify(body.messages);
            if (willing)
              toolCall(response, 101, 'activate_card', {
                instructions: 'Complete the scoped child task with current evidence.',
                card_id: 'card-a',
              });
            else
              toolCall(response, 101, 'write', {
                path: 'record:///status.md?card=project',
                content: 'Decline to activate inactive branch.',
              });
          } else if (!willing && plannerCalls === 2) {
            const result = expectedSettlement(body, root, 'agent:planner:project', 'call-101', 'write', {
              path: 'record:///status.md?card=project', content: 'Decline to activate inactive branch.',
            });
            expect(JSON.parse(result.content).success).toBe(true);
            toolCall(response, 102, 'emit_result', {
              outcome: 'failed',
              summary: 'Declined inactive branch.',
            });
          } else if (willing && plannerCalls === 2) {
            goalInput = JSON.stringify(body.messages);
            toolCall(response, 102, 'activate_card', {
              instructions: 'Complete the scoped child task with current evidence.',
              card_id: 'card-a-a',
            });
          } else throw new Error('Unexpected inactive-branch Planner invocation.');
        } else if (body.model === 'executor-model' && willing) {
          expect(toolNames(body)).toContain('run_command');
          executorCalls++;
          expect(executorCalls).toBe(1);
          leafInput = JSON.stringify(body.messages);
        } else throw new Error('Unexpected request in the inactive-branch fixture.');
      });
      const providerPort = await listen(provider.server);
      try {
        runCli(root, 'init');
        // Cross only after the second create settles; keep both parent decisions ordinary.
        writeFileSync(
          join(root, '.saivage', 'saivage.yaml'),
          stringify(testConfig(providerPort, appPort, 26_505, 27_000)),
        );
        writeCustomPrompts(root);
        app = await start(root);
        expect((await analystChat(app, 'Create the goal.', 0)).toolInvocations[0].result).toMatchObject({
          success: true,
        });
        expect(
          (await analystChat(app, `Create its leaf.\n${'X'.repeat(2_862)}`, 1)).toolInvocations[0]
            .result,
        ).toMatchObject({ success: true });
        const queued = await analystChat(app, 'Urgently notify the inactive leaf.', 2);
        expect(queued.toolInvocations[0].result).toMatchObject({
          success: true,
          data: { queued: true, interruption: { status: 'not_applicable' } },
        });
        expect(plannerCalls).toBe(0);
        expect(app.server.runtimeApplication.runtimeApi.getStatus().status).toBe('stopped');
        expect(
          (await analystChat(app, 'Start the queued project.', 3)).toolInvocations[0].result,
        ).toMatchObject({ success: true });
        await waitUntil(
          () =>
            willing
              ? executorCalls === 1
              : app!.server.runtimeApplication.cardStore.read('project')?.lifecycle.status ===
                'failed',
          'parent branch decision',
        );
        expect(rootInput).toContain(
          "descendant 'card-a-a' needs attention through immediate child 'card-a'",
        );
        const rootRows = readConversation(root, 'agent:planner:project').sourceRows;
        expect(
          rootRows.filter((row) => row.kind === 'tool_call' && row.tool_call_id === 'call-101'),
        ).toHaveLength(1);
        expect(
          rootRows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-101'),
        ).toHaveLength(willing ? 0 : 1);
        if (willing) {
          expect(goalInput).toContain(
            "descendant 'card-a-a' needs attention through immediate child 'card-a-a'",
          );
          expect(leafInput).toContain('queued inactive leaf');
          const goalRows = readConversation(root, 'agent:planner:card-a').sourceRows;
          expect(
            goalRows.filter((row) => row.kind === 'tool_call' && row.tool_call_id === 'call-102'),
          ).toHaveLength(1);
          expect(
            goalRows.filter((row) => row.kind === 'tool_result' && row.tool_call_id === 'call-102'),
          ).toHaveLength(0);
          expect(app.server.runtimeApplication.cardStore.read('card-a-a')?.lifecycle.status).toBe(
            'running',
          );
        } else {
          expect(goalInput).toBe('');
          expect(executorCalls).toBe(0);
          expect(app.server.runtimeApplication.cardStore.read('project')?.lifecycle.status).toBe(
            'failed',
          );
          expect(app.server.runtimeApplication.cardStore.read('card-a-a')?.lifecycle.status).toBe(
            'backlog',
          );
          expect(
            app.server.runtimeApplication.cardStore.read('card-a-a')?.pending_notifications,
          ).toHaveLength(1);
        }
        expect(postSummaryFinalWithoutToolTail).toBe(true);
        expect((await api(app, '/api/runtime/stop-project', { method: 'POST' })).status).toBe(200);
      } finally {
        await provider.close(app);
      }
    },
    60000,
  );

  it('redispatches an urgently stopped active leaf only when its real parent elects activation', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-urgent-leaf-e2e-'));
    roots.push(root);
    const appPort = await unusedPort();
    let app: App | null = null;
    let plannerCalls = 0;
    let executorCalls = 0;
    let redispatchSawDirection = false;
    let resumedWithCorrection = false;
    const analystSession = 'agent:analyst:global';
    const plannerSession = 'agent:planner:project';
    const analystSummary = 'Synthetic Analyst create settlement summary.';
    const plannerSummary = 'Synthetic Planner child activation summary.';
    const immediateChildDirection = "immediate child 'card-a'";
    let plannerSummaryWithDirection = '';
    const activateChild = {
      instructions: 'Complete the scoped child task with current evidence.',
      card_id: 'card-a',
    };
    // Only the first election adds weight to the Planner's interrupted settlement.
    const firstActivation = {
      ...activateChild,
      instructions: `${activateChild.instructions}\n${' '.repeat(10_000)}X`,
    };
    const analystTools = [
      {
        name: 'create_card',
        args: {
          type: 'code',
          parent: 'project',
          title: 'Active child',
          bootstrap_content: `Brief\n${'X'.repeat(3_500)}`,
        },
      },
      { name: 'start_project', args: {} },
      {
        name: 'queue_notification',
        args: {
          card_id: 'card-a',
          kind: 'correction',
          body: 'urgent leaf correction',
          urgency: 'urgent',
        },
      },
    ];
    // Ingress owns the action/final phases; compaction may remove the wire tool tail.
    let activeTurn: {
      action: (typeof analystTools)[number];
      id: number;
      phase: 'action' | 'final' | 'complete';
    } | null = null;
    let summaryCalls = 0;
    let plannerSummaryCalls = 0;
    let postSummaryFinalWithoutToolTail = false;
    function exactCall(rows: SourceRows, id: string, name: string, args: object) {
      const calls = rows.filter((row) => row.kind === 'tool_call' && row.tool_call_id === id);
      expect(calls).toHaveLength(1);
      const row = calls[0]!;
      const call = parseToolCallMessageForModel(JSON.parse(row.content));
      expect(call).toMatchObject({ id, name });
      expect(JSON.parse(call.arguments)).toEqual(args);
      return row;
    }
    function summarySource(body: ChatRequest) {
      const sessions = [analystSession, plannerSession] as const;
      const current = sessions.map((session) => readConversation(root, session).sourceRows);
      const parts = newSummarySource(body);
      const matched = new Set<number>();
      // The Chat adapter preserves material content, not the typed source session.
      for (const { source: identity, kind } of parts) {
        const owners = current.flatMap((rows, index) => {
          const owns = rows.some((row) => {
            if (row.instruction_origin === 'workflow_prompt' || kind === 'message:direct' || kind.startsWith('workflow:'))
              return row.id === identity && kind === expectedDirectKind(row);
            if (kind.startsWith('message:') || kind.startsWith('evidence:'))
              return row.id === identity;
            const result = loggedToolResultIdentity(row);
            if (!result) return false;
            const pair = `${result.source_input_id}:${result.tool_call_id}`;
            return (
              (kind === `tool_arguments:${row.tool}` && identity === `${pair}:arguments`) ||
              (kind === `tool_result:${row.tool}` && identity === `${pair}:result`) ||
              (kind === `tool_bundle:${row.tool}` && identity === pair)
            );
          });
          return owns ? [index] : [];
        });
        if (owners.length !== 1)
          throw new Error(`Urgent-leaf summary material (${kind}) lacks one current source owner.`);
        matched.add(owners[0]!);
      }
      if (matched.size !== 1)
        throw new Error('Urgent-leaf summary request lacks an unambiguous current source session.');
      const index = [...matched][0]!;
      return { session: sessions[index], rows: current[index]!, parts };
    }
    const ingress: string[] = [];
    const analystChat = async (app: App, content: string, actionIndex: number) => {
      expect(activeTurn).toBeNull();
      ingress.push(content);
      const turn = {
        action: analystTools[actionIndex]!,
        id: actionIndex + 1,
        phase: 'action' as 'action' | 'final' | 'complete',
      };
      activeTurn = turn;
      const result = await provider.chat(app, content);
      expect(result.toolInvocations).toHaveLength(1);
      expect(result.toolInvocations[0].tool).toBe(turn.action.name);
      expect(result.toolInvocations[0].params).toEqual(turn.action.args);
      expect(result.toolInvocations[0].result.success).toBe(true);
      expect(turn.phase).toBe('complete');
      activeTurn = null;
      return result;
    };
    const provider = checkedProvider(async (request, response) => {
      if (request.url !== '/v1/chat/completions') {
        response.statusCode = 404;
        response.end();
        return;
      }
      const body = await requestBody(request);
      if (isSummaryRequest(body)) {
        const source = summarySource(body);
        if (source.session === plannerSession) {
          expect(plannerCalls).toBe(1);
          const activation = canonicalPair(source.rows, 'call-101');
          expect(activation.name).toBe('activate_card');
          expect(JSON.parse(activation.arguments)).toEqual(firstActivation);
          expect(JSON.parse(activation.result.content)).toMatchObject({ success: false });
          expect(++plannerSummaryCalls).toBe(1);
          expect(source.parts.filter(part => part.kind.startsWith('tool_'))).toEqual(sourceComponents(activation));
          const briefs = source.rows.filter(row => row.kind === 'record_prompt' &&
            row.record_prompt?.reason === 'initial' &&
            row.record_observations?.[0]?.observed.record_name === 'brief.md');
          expect(briefs).toHaveLength(1);
          const brief = briefs[0]!;
          expect(brief.instruction_origin).toBe('workflow_prompt');
          expect(source.parts.filter(part => part.source === brief.id)).toEqual([
            { source: brief.id, kind: 'workflow:record', body: brief.content },
          ]);
          const directions = source.rows.filter(row =>
            row.role === 'user' &&
            row.content.startsWith(`{"${notificationLabel}":`) &&
            JSON.parse(row.content)[notificationLabel].startsWith('Urgent notification '),
          );
          expect(directions).toHaveLength(1);
          expect(directions[0]!.instruction_origin).toBeUndefined();
          const { id, content } = directions[0]!;
          const original = JSON.parse(content)[notificationLabel];
          expect(original).toMatch(/^Urgent notification '[0-9a-f-]+' for descendant 'card-a' needs attention through immediate child 'card-a' \(status observed when queued: running\)\./u);
          expect(content).toBe(notificationTextFor(original));
          expect(source.parts.filter(part => part.source === id)).toEqual([
            { source: id, kind: 'message:direct', body: content },
          ]);
          plannerSummaryWithDirection = `${plannerSummary}\n${content}`;
          finalMessage(response, plannerSummaryWithDirection);
          return;
        }
        expect(activeTurn).toMatchObject({ id: 1, phase: 'final' });
        expectAnalystIngress(source.rows, source.parts, ingress, 1);
        const create = analystTools[0]!;
        const pair = canonicalPair(source.rows, 'call-1');
        expect(pair.name).toBe(create.name);
        expect(JSON.parse(pair.arguments)).toEqual(create.args);
        expect(JSON.parse(pair.result.content)).toMatchObject({ success: true });
        expect(source.parts.filter(part => part.kind.startsWith('tool_')))
          .toEqual(sourceComponents(pair));
        expect(++summaryCalls).toBe(1);
        finalMessage(response, analystSummary);
        return;
      }
      if (body.model === 'analyst-model' && toolNames(body).includes('show_config')) {
        expect(toolNames(body)).toContain('start_project');
        if (!activeTurn || activeTurn.phase === 'complete')
          throw new Error('Unexpected Analyst call.');
        if (activeTurn.phase === 'final') {
          if (activeTurn.id === 1) {
            expect(summaryCalls).toBe(1);
            expectSummaryMarker(body, analystSummary);
            expect(
              body.messages.some(
                (message) =>
                  message.tool_call_id === 'call-1' ||
                  message.tool_calls?.some((call) => call.id === 'call-1'),
              ),
            ).toBe(false);
            expect(body.messages.at(-1)?.role).not.toBe('tool');
            postSummaryFinalWithoutToolTail = true;
          } else {
            expectedSettlement(
              body,
              root,
              analystSession,
              `call-${activeTurn.id}`,
              activeTurn.action.name,
              activeTurn.action.args,
            );
          }
          activeTurn.phase = 'complete';
          finalMessage(response);
          return;
        }
        expect(body.messages.at(-1)?.role).toBe('user');
        activeTurn.phase = 'final';
        toolCall(response, activeTurn.id, activeTurn.action.name, activeTurn.action.args);
        return;
      } else if (body.model === 'planner-model') {
        expect(toolNames(body)).toContain('activate_card');
        plannerCalls++;
        if (plannerCalls === 2) {
          expect(plannerSummaryCalls).toBe(1);
          expectSummaryMarker(body, plannerSummaryWithDirection);
          redispatchSawDirection = body.messages.some((message) =>
            message.content.includes(immediateChildDirection),
          );
          expect(redispatchSawDirection).toBe(true);
        }
        if (plannerCalls <= 2)
          toolCall(
            response, 100 + plannerCalls, 'activate_card',
            plannerCalls === 1 ? firstActivation : activateChild,
          );
        else expect(plannerCalls).toBe(3); // Hold the ordinary continuation for Stop.
      } else if (body.model === 'executor-model') {
        executorCalls++;
        if (executorCalls === 2)
          resumedWithCorrection = body.messages.some((message) =>
            message.role === 'user' && message.content === notificationTextFor('urgent leaf correction'),
          );
        expect(executorCalls).toBeLessThanOrEqual(2);
      } else {
        throw new Error('Unexpected urgent-leaf provider request.');
      }
    });
    const providerPort = await listen(provider.server);
    try {
      runCli(root, 'init');
      // The create brief and first election also reach the Executor. Restore
      // pressure only on the originating roles (including the shorter plan
      // task), counting the newline in each fixture-only blank line.
      for (const [role, bytes] of [['planner', 5_390], ['analyst', 938]] as const) {
        appendFileSync(
          join(root, '.saivage', 'config', 'prompts', 'fragments', '_shared', `project-guidance-${role}.md`),
          `${' '.repeat(bytes - 1)}\n`,
        );
      }
      // Fold the settled create and interrupted election, not either ingress.
      // Reserve enough output for the padded tool arguments on both routes.
      const config = testConfig(providerPort, appPort, 28_130, 29_090);
      config.models.routes.analyst!.max_tokens = 2_048;
      config.models.routes.planner!.max_tokens = 2_048;
      writeFileSync(
        join(root, '.saivage', 'saivage.yaml'),
        stringify(config),
      );
      writeCustomPrompts(root);
      app = await start(root);
      expect(
        (await analystChat(app, 'Create the code child.', 0)).toolInvocations[0]
          .result,
      ).toMatchObject({ success: true });
      expect((await analystChat(app, 'Start project work.', 1)).toolInvocations[0].result).toMatchObject({
        success: true,
      });
      await waitUntil(() => executorCalls === 1, 'active child provider request');
      const urgent = await analystChat(app, 'Urgently notify the child.', 2);
      expect(urgent.toolInvocations[0].result).toMatchObject({
        success: true,
        data: {
          queued: true,
          interruption: { status: 'interrupted', stopped_card_ids: ['card-a'] },
        },
      });
      await waitUntil(() => executorCalls === 2, 'redispatched child recipient');
      expect(redispatchSawDirection).toBe(true);
      expect(resumedWithCorrection).toBe(true);
      exactCall(
        readConversation(root, plannerSession).sourceRows,
        'call-102',
        'activate_card',
        activateChild,
      );
      expect(app.server.runtimeApplication.cardStore.read('card-a')?.lifecycle.status).toBe(
        'running',
      );
      expect(postSummaryFinalWithoutToolTail).toBe(true);
      expect((await api(app, '/api/runtime/stop-project', { method: 'POST' })).status).toBe(200);
    } finally {
      await provider.close(app);
    }
  }, 60000);

  it('queues normal steering while running and replaces an urgent root through real Analyst/server/provider paths', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-notification-server-e2e-'));
    roots.push(root);
    const appPort = await unusedPort();
    let app: App | null = null;
    let plannerCalls = 0;
    let initialPlannerClosed = false;
    let replacementInput = '';
    let resumedSummaryResponse: ServerResponse | undefined;
    const summaryRequests: ChatRequest[] = [];
    let analystSends = 0;
    let urgent: ReturnType<typeof analystChat> | undefined;
    const analystTools = [
      { name: 'start_project', args: {} },
      {
        name: 'queue_notification',
        args: {
          card_id: 'project',
          kind: 'correction',
          body: 'normal steering',
          urgency: 'normal',
        },
      },
      {
        name: 'queue_notification',
        args: {
          card_id: 'project',
          kind: 'correction',
          body: `urgent root steering\n${'X'.repeat(4_000)}`,
          urgency: 'urgent',
        },
      },
    ];
    // Ingress owns the action/final phases; compaction may remove the wire tool tail.
    let activeTurn: {
      action: (typeof analystTools)[number];
      id: number;
      phase: 'action' | 'final' | 'complete';
    } | null = null;
    let summaryCalls = 0;
    let postSummaryFinalWithoutToolTail = false;
    const ingress: string[] = [];
    const analystChat = async (app: App, content: string, actionIndex: number) => {
      expect(activeTurn).toBeNull();
      ingress.push(content);
      const turn = {
        action: analystTools[actionIndex]!,
        id: actionIndex + 1,
        phase: 'action' as 'action' | 'final' | 'complete',
      };
      activeTurn = turn;
      const result = await provider.chat(app, content);
      expect(result.toolInvocations).toHaveLength(1);
      expect(result.toolInvocations[0].tool).toBe(turn.action.name);
      expect(result.toolInvocations[0].params).toEqual(turn.action.args);
      expect(turn.phase).toBe('complete');
      activeTurn = null;
      return result;
    };
    const provider = checkedProvider(async (request, response) => {
      if (request.url !== '/v1/chat/completions') {
        response.statusCode = 404;
        response.end();
        return;
      }
      const body = await requestBody(request);
      if (body.model === 'analyst-model') analystSends++;
      if (isSummaryRequest(body)) {
        // Transport scaffolding only, not a claim of historical fidelity.
        expect(activeTurn).toMatchObject({ id: 3, phase: 'final' });
        const rows = readConversation(root, 'agent:analyst:global').sourceRows;
        const { sources } = expectSessionSummary(body, rows, ['call-1', 'call-2', 'call-3']);
        expectAnalystIngress(rows, sources, ingress, 3);
        summaryRequests.push(body);
        if (++summaryCalls === 1) {
          response.writeHead(503, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ error: { code: 'server_is_overloaded' } }));
        } else {
          expect(summaryCalls).toBe(2);
          resumedSummaryResponse = response;
        }
        return;
      }
      if (body.model === 'analyst-model' && toolNames(body).includes('show_config')) {
        expect(toolNames(body)).toContain('start_project');
        if (!activeTurn || activeTurn.phase === 'complete')
          throw new Error('Unexpected Analyst call.');
        if (activeTurn.phase === 'final') {
          if (activeTurn.id === 3) {
            expect(summaryCalls).toBe(2);
            expectSummaryMarker(body, 'Synthetic fixture summary.');
            expect(body.messages.some(message =>
              message.tool_call_id === 'call-3' || message.tool_calls?.some(call => call.id === 'call-3'))).toBe(false);
            expect(body.messages.at(-1)?.role).not.toBe('tool');
            postSummaryFinalWithoutToolTail = true;
          } else {
            expectedSettlement(body, root, 'agent:analyst:global', `call-${activeTurn.id}`, activeTurn.action.name, activeTurn.action.args);
          }
          activeTurn.phase = 'complete';
          finalMessage(response);
          return;
        }
        expect(body.messages.at(-1)?.role).toBe('user');
        activeTurn.phase = 'final';
        toolCall(response, activeTurn.id, activeTurn.action.name, activeTurn.action.args);
        return;
      }
      if (body.model === 'planner-model') {
        expect(toolNames(body)).toContain('activate_card');
        plannerCalls++;
        if (plannerCalls === 1) {
          response.once('close', () => { initialPlannerClosed = true; });
        } else if (plannerCalls === 2) {
          replacementInput = JSON.stringify(body.messages);
        } else throw new Error('Unexpected urgent-root Planner invocation.');
      } else throw new Error('Unexpected request in the urgent-root fixture.');
    });
    const providerPort = await listen(provider.server);
    try {
      expect(runCli(root, 'init')).toContain('Configuration materialized from template classic');
      // Only the settled urgent action crosses the Analyst trigger. Leave room for
      // its padded tool output and for the replacement Planner to see both notices.
      const config = testConfig(providerPort, appPort, 28_700, 100_000);
      config.models.routes.analyst!.max_tokens = 2_048;
      writeFileSync(
        join(root, '.saivage', 'saivage.yaml'),
        stringify(config),
      );
      writeCustomPrompts(root);
      app = await start(root);
      expect((await analystChat(app, 'Start project work.', 0)).toolInvocations[0].result.success).toBe(true);
      await waitUntil(() => plannerCalls === 1, 'initial live root provider request');
      const planner = 'agent:planner:project';
      const analyst = 'agent:analyst:global';
      expect((await currentAgentConversation(app, planner)).segment_id).toEqual(expect.any(String));
      expect((await agentDetail(app, planner)).provider_wait).toBeNull();
      const normal = await analystChat(app, 'Queue ordinary root context while running.', 1);
      expect(normal.toolInvocations[0].result).toMatchObject({
        success: true,
        data: { queued: true, interruption: { status: 'not_requested' } },
      });
      expect(app.server.runtimeApplication.runtimeApi.getStatus().status).toBe('running');
      expect(initialPlannerClosed).toBe(false);
      urgent = analystChat(
        app,
        'Urgently interrupt the current root work.',
        2,
      );
      void urgent.catch(() => undefined);
      const asleep = await observedProviderWait(app, analyst);
      expect(asleep.provider_wait).toMatchObject({
        purpose: 'internal-summary', reason: 'overload',
        outage: { attempts: 1, elapsed_ms: expect.any(Number), last_failure: 'server_overloaded', eligible_at: asleep.provider_wait.reevaluate_at },
      });
      expect(asleep.session.compaction).toMatchObject({ fold_in_flight: true, folds_done: 0 });
      const reevaluation = Date.parse(asleep.provider_wait.reevaluate_at);
      expect(reevaluation).toBeGreaterThan(Date.now());
      expect(reevaluation - Date.now()).toBeLessThanOrEqual(30_000);
      expect(summaryCalls).toBe(1);
      const sendsWhileSleeping = analystSends;
      const before = await currentAgentConversation(app, analyst);
      expect((await agentDetail(app, planner)).provider_wait).toBeNull();
      const bracket = await agentDetail(app, analyst);
      expect(bracket.provider_wait).toEqual(asleep.provider_wait);
      expect(bracket.session.compaction).toEqual(asleep.session.compaction);
      expect(await currentAgentConversation(app, analyst)).toEqual(before);
      expect(reevaluation).toBeGreaterThan(Date.now());
      expect(summaryCalls).toBe(1);
      // The urgent tool may already have dispatched the replacement Planner.
      // Only the sleeping Analyst's sends and transcript should stay unchanged.
      expect(analystSends).toBe(sendsWhileSleeping);
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, reevaluation - Date.now())));
      await waitUntil(() => resumedSummaryResponse !== undefined, 'resumed Analyst summary send');
      expect(analystSends).toBe(sendsWhileSleeping + 1);
      expect(summaryRequests).toEqual([summaryRequests[0], summaryRequests[0]]);
      expect(await agentDetail(app, analyst)).toMatchObject({
        session: { compaction: asleep.session.compaction },
        provider_wait: null,
      });
      expect(await currentAgentConversation(app, analyst)).toEqual(before);
      finalMessage(resumedSummaryResponse!, 'Synthetic fixture summary.');
      expect((await urgent).toolInvocations[0].result).toMatchObject({
        success: true,
        data: {
          queued: true,
          interruption: { status: 'interrupted', stopped_card_ids: ['project'] },
        },
      });
      await waitUntil(() => initialPlannerClosed && plannerCalls === 2, 'old root cancellation and replacement provider request');
      expect(replacementInput).toContain('normal steering');
      expect(replacementInput).toContain('urgent root steering');
      expect(app.server.runtimeApplication.cardStore.read('project')?.lifecycle.status).toBe(
        'running',
      );
      const rows = app.server.runtimeApplication.cardStore.listCardVersions('project');
      if (rows.kind !== 'found') throw new Error('Missing root version history.');
      const reasons = rows.value.map((version) => version.change?.change_reason);
      expect(
        reasons.filter(
          (reason) => reason === 'recovery stopped lifecycle' || reason === 'STOPPED activation',
        ),
      ).toEqual(['recovery stopped lifecycle', 'STOPPED activation']);
      expect(postSummaryFinalWithoutToolTail).toBe(true);
      expect((await api(app, '/api/runtime/stop-project', { method: 'POST' })).status).toBe(200);
    } finally {
      try {
        await provider.close(app);
      } finally {
        await urgent?.catch(() => undefined);
      }
    }
  }, 75_000);
  it('covers configured workflows, restart-only routing, recovery, and offline reset without retained state', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-disposable-production-'));
    roots.push(root);
    const appPort = await unusedPort();
    let app: App | null = null;
    let analystPlan = 0;
    let oldPlannerCalls = 0;
    let recoveryPlannerCalls = 0;
    let executorCalls = 0;
    let reviewerCalls = 0;
    let summaryCalls = 0;
    let oldPlannerBlocked = false;
    let oldPlannerRequestClosed = false;
    let activationToolResult = '';
    let rootStatusClosedBeforeReview = false;
    const offeredTools = new Map<string, string[]>();
    const requestedMaxTokens = new Map<string, number>();
    const summaryRequests: ChatRequest[] = [];
    const summaryExecutorCounts: number[] = [];
    let originalExecutorConversation: ReturnType<typeof readConversation> | undefined;
    let publishedExecutorSegment: ReturnType<typeof readCurrentConversationSegment> = null;
    let continuedExecutorSegment: ReturnType<typeof readCurrentConversationSegment> = null;
    let publishedExecutorRequest: ChatRequest | undefined;
    let continuedExecutorRequest: ChatRequest | undefined;
    let summaryCallsBeforeC = 0;
    // At the Executor window below, write/A fit and B triggers the fold.
    // B and the oversized corrected summary force endpoint extension; C fits
    // after the resulting short summary without changing the selected segment.
    // Cutting ASCII padding from 20,000 to 12,000 saves 2,000 estimated
    // tokens independently for A and C, not an exact remaining capacity.
    const paddingLength = 12_000;
    const sourceA = `Unresolved task: finish card-a verification. Constraint: preserve exact admission. Decision: continue without replay. Exact identifier: record:///status.md?card=card-a. Next action: read the second source. ${'X'.repeat(paddingLength)}`;
    const sourceB = `Refreshed unresolved task from the second observation. Constraint: never replay prior effects. Decision: use the new observation. Exact identifier: card-a. Next action: emit verification. ${'Y'.repeat(31_000)}`;
    const sourceC = `Later refreshed history after two distinct reads. Constraint: preserve each settled effect exactly once. Decision: finish after this observation. Exact identifier: compaction-source-c.txt. Next action: emit verification. ${'Z'.repeat(paddingLength)}`;
    const evidence = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
    const traceFile = evidence ? join(evidence, 'r3-disposable-diagnostic.jsonl') : null;
    if (traceFile) writeFileSync(traceFile, '');
    const trace = (phase: string, detail = '') => { if (traceFile) appendFileSync(traceFile, JSON.stringify({ time: Date.now(), phase, analystPlan, oldPlannerCalls, recoveryPlannerCalls, executorCalls, reviewerCalls, detail }) + '\n'); };
    let pendingAnalyst: { id: string; name: string; args: object } | null = null;
    const submitAnalystStep = async (step: number, content: string) => {
      expect(analystPlan).toBe(step - 1); expect(pendingAnalyst).toBeNull();
      trace('chat begin', String(step));
      const result = await provider.chat(app!, content);
      expect(analystPlan).toBe(step); expect(pendingAnalyst).toBeNull();
      trace('chat settled', String(step));
      return result;
    };
    const incompleteSummary = 'INCOMPLETE SUMMARY MUST NEVER CONTINUE';
    const correctedSummary = `Unresolved task: finish card-a verification. Constraint: preserve exact admission. Decision: continue without replay because the write effect already succeeded. Exact identifier: record:///status.md?card=card-a. Next action: emit the workflow result. ${'P'.repeat(30_000)}`;
    const finalSummary =
      'Refreshed history: the status write and A/B reads succeeded. Constraint: do not duplicate settled tool effects. Decision: emit verification next. Exact identifier: card-a. Next action: call emit_result.';
    const recoverySummary = 'The project plan recovered; the status write and child card-a activation succeeded. The child is done and independent review approved. Reconcile the current accepted evidence into the closed project status.';
    let recoverySummaries = 0;
    let interruptedPlannerInput: string;
    const executorEffects: string[] = [];
    const analystTools: Array<{ name: string; args: object }> = [
      {
        name: 'write',
        args: {
          path: 'record:///brief.md?card=project',
          content: 'Disposable Analyst bootstrap edit.',
        },
      },
      {
        name: 'create_card',
        args: {
          type: 'code',
          parent: 'project',
          title: 'Promoted child',
          bootstrap_content: 'Produce and review child evidence.',
        },
      },
      {
        name: 'create_card',
        args: {
          type: 'goal',
          parent: 'card-a',
          title: 'Forbidden nested goal',
          bootstrap_content: 'Must be rejected by parent narrowing.',
        },
      },
      {
        name: 'reconfigure',
        args: { action: 'set_agent_model_route', agent: 'planner', model_route: 'executor' },
      },
      { name: 'show_config', args: {} },
      { name: 'start_project', args: {} },
      { name: 'start_project', args: {} },
    ];

    const provider = checkedProvider(async (request, response) => {
      if (request.url !== '/v1/chat/completions') {
        response.statusCode = 404;
        response.end();
        return;
      }
      const body = await requestBody(request);
      const names = toolNames(body);
      const last = body.messages.at(-1);
      if (isSummaryRequest(body)) {
        if (recoveryPlannerCalls === 3 && reviewerCalls === 4) {
          expect(recoverySummaries).toBe(0);
          expect(executorCalls).toBe(5);
          expect(summaryCalls).toBe(3);
          const rows = readConversation(root, 'agent:planner:project').sourceRows;
          const { sources, pairs } = expectSessionSummary(body, rows, ['call-100', 'call-200', 'call-201', 'call-202']);
          expect(sources.filter(part => part.kind === 'message:recovery_notice')).toEqual([
            { source: `${interruptedPlannerInput}:model-recovered`, kind: 'message:recovery_notice', body: EXPECTED_RECOVERY_PRESENTATION },
          ]);
          for (const pair of pairs) expect(JSON.parse(pair.result.content).success).toBe(true);
          expect(pairs[2]!.result.content === activationToolResult).toBe(true);
          expect(pairs[3]!.name).toBe('emit_result');
          expect(JSON.parse(pairs[3]!.arguments).outcome).toBe('admit_review');
          expect(sources.at(-1)).toMatchObject({
            source: rows.filter(row => row.kind === 'record_prompt').at(-1)!.id, kind: 'workflow:record',
          });
          recoverySummaries++;
          finalMessage(response, recoverySummary);
          return;
        }
        expect(recoveryPlannerCalls).toBe(2);
        expect(executorCalls).toBe(3);
        expect(reviewerCalls).toBe(0);
        expect(summaryCalls).toBeLessThan(3);
        const conversation = readConversation(root, 'agent:executor:card-a');
        const rows = conversation.sourceRows;
        const ids = summaryCalls === 2 ? ['call-302'] : ['call-300', 'call-301'];
        expect(canonicalPair(rows, 'call-302').name).toBe('read');
        expect(rows.some(row => row.tool_call_id === 'call-303')).toBe(false);
        expect(newSummarySource(body)).toEqual(ids.flatMap(id => sourceComponents(canonicalPair(rows, id))));
        expect(inheritedHistory(body)).toEqual(summaryCalls === 2 ? [correctedSummary] : []);
        expect(body.messages[0]!.content.includes('6000 UTF-8 bytes')).toBe(summaryCalls === 1);
        summaryCalls += 1;
        summaryRequests.push(body);
        summaryExecutorCounts.push(executorCalls);
        if (summaryCalls === 1) {
          originalExecutorConversation = conversation;
          response.setHeader('content-type', 'application/json');
          response.end(
            JSON.stringify({
              choices: [{ message: { content: incompleteSummary }, finish_reason: 'length' }],
            }),
          );
        } else if (summaryCalls === 2) {
          finalMessage(response, correctedSummary);
        } else {
          finalMessage(response, finalSummary);
        }
        return;
      }
      const isAnalyst = body.model === 'analyst-model' && names.includes('show_config');
      const isPlanner = (body.model === 'planner-model' || body.model === 'executor-model') && names.includes('activate_card');
      const isExecutor = body.model === 'executor-model' && names.includes('run_command') && !isPlanner;
      const isReviewer = body.model === 'reviewer-model' && names.includes('emit_result');
      if (!isAnalyst && !isPlanner && !isExecutor && !isReviewer)
        throw new Error('Unexpected model or tools in the configured workflow fixture.');
      const agent = isAnalyst
        ? 'analyst'
        : isPlanner
          ? 'planner'
          : isExecutor
            ? 'executor'
            : 'reviewer';
      offeredTools.set(agent, names);
      requestedMaxTokens.set(agent, body.max_tokens);

      if (isAnalyst) {
        trace('Analyst provider request', `last=${last?.role}`);
        response.once('finish', () => trace('Analyst provider response finished', String(response.statusCode)));
        if (pendingAnalyst) {
          expectedSettlement(body, root, 'agent:analyst:global', pendingAnalyst.id, pendingAnalyst.name, pendingAnalyst.args);
          trace('Analyst settlement consumed', pendingAnalyst.id);
          if (process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE) writeFileSync(join(process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE, `r3-disposable-${pendingAnalyst.id}-request.json`), JSON.stringify(body, null, 2));
          pendingAnalyst = null;
          finalMessage(response);
          return;
        }
        const planned = analystTools[analystPlan++];
        if (!planned) { trace('fixture failure', 'Unexpected Analyst provider request.'); throw new Error('Unexpected Analyst provider request.'); }
        trace('emit Analyst call', `call-${analystPlan}:${planned.name}`);
        pendingAnalyst = { id: `call-${analystPlan}`, ...planned };
        toolCall(response, analystPlan, planned.name, planned.args);
        return;
      }

      if (isPlanner && body.model === 'planner-model') {
        oldPlannerCalls += 1;
        if (oldPlannerCalls === 1) {
          toolCall(response, 100, 'write', {
            path: 'record:///status.md?card=project',
            // Keep the Planner below the fold threshold through child return, then trigger at post-review assessment.
            content: `Pre-restart open planning status.\n${' '.repeat(11_817)}X`,
          });
          return;
        }
        expect(oldPlannerCalls).toBe(2);
        oldPlannerBlocked = true;
        response.once('close', () => {
          oldPlannerRequestClosed = true;
        });
        return;
      }

      if (isPlanner && body.model === 'executor-model') {
        recoveryPlannerCalls += 1;
        expect(body.messages.filter(message => message.role === 'system' && message.content === EXPECTED_RECOVERY_PRESENTATION)).toHaveLength(1);
        if (recoveryPlannerCalls === 1) {
          const rows = readConversation(root, 'agent:planner:project').sourceRows;
          const marker = rows.find(row => row.kind === 'activity' && JSON.parse(row.content).event === 'activation_open')!;
          interruptedPlannerInput = JSON.parse(marker.content).input_id;
          expect(rows.filter(row => row.kind === 'model_recovered')).toEqual([
            expect.objectContaining({ id: `${interruptedPlannerInput}:model-recovered`, content: MODEL_RECOVERY_NOTICE_TEXT }),
          ]);
          toolCall(response, 200, 'write', {
            path: 'record:///status.md?card=project',
            content: 'Recovered plan with closed child evidence.',
          });
        } else if (recoveryPlannerCalls === 2) {
          toolCall(response, 201, 'activate_card', {
            instructions: 'Complete the scoped child task with current evidence.',
            card_id: 'card-a',
          });
        } else if (recoveryPlannerCalls === 3) {
          activationToolResult = expectedSettlement(body, root, 'agent:planner:project', 'call-201', 'activate_card', { instructions: 'Complete the scoped child task with current evidence.', card_id: 'card-a' }).content;
          trace('activation settlement consumed', 'call-201');
          if (process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE) writeFileSync(join(process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE, 'r3-disposable-activation-request.json'), JSON.stringify(body, null, 2));
          if (activationToolResult.includes('"outcome":"failed"'))
            throw new Error('Child failed before parent review.');
          toolCall(response, 202, 'emit_result', {
            outcome: 'admit_review',
            summary: 'Parent submits after promoted child completion.',
          });
        } else if (recoveryPlannerCalls === 4) {
          expect(recoverySummaries).toBe(1);
          expectSummaryMarker(body, recoverySummary);
          const history = readConversation(root, 'agent:planner:project').effectiveCompactedHistory!;
          expect(history.summaryText).toBe(recoverySummary);
          expect(history.requiredModelFacts.latestRecovery).toEqual({
            activationInputId: interruptedPlannerInput, sourceMessageId: `${interruptedPlannerInput}:model-recovered`,
          });
          toolCall(response, 203, 'write', { path: 'record:///status.md?card=project', content: 'Finite parent objective fulfilled by closed child evidence and applicable current independent review; no continuing obligation remains. Review record:///review.md?card=project&v=1 remains independent evidence.' });
        } else if (recoveryPlannerCalls === 5) {
          toolCall(response, 204, 'emit_result', { outcome: 'complete_reviewed', summary: 'Finite parent objective reconciled with independent acceptance.' });
        } else throw new Error(`Unexpected recovery Planner call ${recoveryPlannerCalls}.`);
        return;
      }

      if (isExecutor) {
        executorCalls += 1;
        if (executorCalls === 1) {
          // Chat serialization preserves canonical tool fields. Account for the
          // new surface without removing either tool from the actual invocation.
          // The original 2,000-token tool allowance excludes the additional
          // savings from reducing A and C padding.
          const tools = body.tools ?? [];
          const priorTools = tools.filter(({ function: tool }) =>
            tool.name !== 'list_observed_collections' && tool.name !== 'query_observed_collections');
          const currentToolBytes = Buffer.byteLength(JSON.stringify(tools), 'utf8');
          const priorToolBytes = Buffer.byteLength(JSON.stringify(priorTools), 'utf8');
          const addedStaticTokens = Math.ceil(currentToolBytes / 4) - Math.ceil(priorToolBytes / 4);
          expect(tools.length - priorTools.length).toBe(2);
          expect(addedStaticTokens).toBeGreaterThan(0);
          expect(addedStaticTokens).toBeLessThan(2_000);
          console.info('Disposable compaction fixture tool accounting', {
            currentToolBytes, priorToolBytes, addedStaticTokens, payloadHeadroomTokens: 2_000,
          });
        }
        if (executorCalls === 1) {
          executorEffects.push('status-write');
          toolCall(response, 300, 'write', {
            path: 'record:///status.md?card=card-a',
            content: 'Ordered child status export.',
          });
        } else if (executorCalls === 2) {
          executorEffects.push('first-large-read');
          toolCall(response, 301, 'read', { path: 'project:///compaction-source-a.txt' });
        } else if (executorCalls === 3) {
          executorEffects.push('second-large-read');
          toolCall(response, 302, 'read', { path: 'project:///compaction-source-b.txt' });
        } else if (executorCalls === 4) {
          publishedExecutorRequest = body;
          publishedExecutorSegment = readCurrentConversationSegment(root, 'agent:executor:card-a');
          summaryCallsBeforeC = summaryCalls;
          executorEffects.push('third-large-read');
          toolCall(response, 303, 'read', { path: 'project:///compaction-source-c.txt' });
        } else if (executorCalls === 5) {
          continuedExecutorRequest = body;
          continuedExecutorSegment = readCurrentConversationSegment(root, 'agent:executor:card-a');
          toolCall(response, 304, 'emit_result', {
            outcome: 'verify',
            summary: 'Promoted executor summary.',
          });
        } else throw new Error(`Unexpected Executor call ${executorCalls}.`);
        return;
      }

      reviewerCalls += 1;
      if (reviewerCalls === 1)
        toolCall(response, 400, 'write', {
          path: 'record:///review.md?card=card-a',
          content: 'Child review export.',
        });
      else if (reviewerCalls === 2)
        toolCall(response, 401, 'emit_result', {
          outcome: 'approved',
          summary: 'Verifier summary must not be promoted.',
        });
      else if (reviewerCalls === 3) {
        const cards = app!.server.runtimeApplication.cardStore;
        const status = cards.readRecordCurrent('project', 'status.md');
        rootStatusClosedBeforeReview =
          status.kind === 'found' &&
          status.value.projection?.accepted?.content ===
            'Recovered plan with closed child evidence.';
        toolCall(response, 402, 'write', {
          path: 'record:///review.md?card=project',
          content: 'Root review after closed plan status.',
        });
      } else if (reviewerCalls === 4)
        toolCall(response, 403, 'emit_result', {
          outcome: 'approved',
          summary: 'Root review approved.',
        });
      else
        throw new Error(`Unexpected Reviewer call ${reviewerCalls}.`);
    });
    const providerPort = await listen(provider.server);

    try {
      const freshInitOutput = runCli(root, 'init');
      expect(freshInitOutput).toContain(`Project layout initialized at ${root}`);
      expect(freshInitOutput).toContain('Configuration materialized from template classic');
      expect(readCommittedCardCurrent(root, 'project')).toMatchObject({
        kind: 'found',
        value: { card: { id: 'project' } },
      });
      writeFileSync(join(root, 'compaction-source-a.txt'), sourceA);
      writeFileSync(join(root, 'compaction-source-b.txt'), sourceB);
      writeFileSync(join(root, 'compaction-source-c.txt'), sourceC);
      // Only the pre-restart Planner uses planner-model. Recovery and the child share executor-model.
      const config = testConfig(providerPort, appPort, 100_000, 27_000);
      config.providers.fake!.modelCapabilities = {
        ...config.providers.fake!.modelCapabilities,
        'executor-model': { contextWindowTokens: 28_000 },
      };
      writeFileSync(join(root, '.saivage', 'saivage.yaml'), stringify(config));
      writeCustomPrompts(root);

      app = await start(root);
      expect((await api(app, '/api/debug/graphs', {}, false)).status).toBe(401);
      const firstGraphs = await api(app, '/api/debug/graphs');
      expect(firstGraphs.status).toBe(200);
      const projectGraph = firstGraphs.body.graphs.find(
        (graph: any) => graph.card_type === 'project',
      );
      const codeGraph = firstGraphs.body.graphs.find((graph: any) => graph.card_type === 'code');
      expect(projectGraph.nodes.find((node: any) => node.node_id === 'plan').execution.model.route).toBe(
        'planner',
      );
      expect(codeGraph.edges.find((edge: any) => edge.outcome === 'approved')).toMatchObject({
        export_records: ['status.md', 'review.md'],
        promotion: { kind: 'latest-node', node_id: 'execute' },
      });
      expect(
        projectGraph.nodes.find((node: any) => node.execution.agent_name === 'reviewer').execution.capabilities.grants.flatMap((grant: any) => grant.tools),
      ).not.toContain('mcp_tool_call');

      trace('bootstrap chat begin');
      const edited = await submitAnalystStep(1, 'Edit the root bootstrap record.');
      trace('bootstrap chat settled');
      expect(edited.toolInvocations).toHaveLength(1);
      expect(edited.toolInvocations[0].result.success).toBe(true);
      expect(
        app.server.runtimeApplication.cardStore.readRecordCurrent('project', 'brief.md'),
      ).toMatchObject({
        kind: 'found',
        value: { projection: { accepted: { content: 'Disposable Analyst bootstrap edit.' } } },
      });
      await submitAnalystStep(2, 'Create the permitted code child under project.');
      expect(app.server.runtimeApplication.cardStore.read('card-a')).toMatchObject({
        type: 'code',
        lifecycle: { status: 'backlog' },
      });
      const narrowed = await submitAnalystStep(
        3,
        'Attempt a goal under the code parent; it must be narrowed away.',
      );
      expect(narrowed.toolInvocations[0].result.error).toContain(
        "child type 'goal' is not permitted under 'code'",
      );

      const changed = await submitAnalystStep(
        4,
        'Change Planner to the Executor model route for the next restart.',
      );
      expect(changed.toolInvocations[0].result.data.requires_restart).toBe(true);
      const shown = await submitAnalystStep(5, 'Show the next-start configuration.');
      expect(shown.toolInvocations[0].result.data.config.agents.planner.model_route).toBe(
        'executor',
      );
      const unchangedGraphs = await api(app, '/api/debug/graphs');
      expect(
        unchangedGraphs.body.graphs
          .find((graph: any) => graph.card_type === 'project')
          .nodes.find((node: any) => node.node_id === 'plan').execution.model.route,
      ).toBe('planner');

      const started = await submitAnalystStep(6, 'Start the project with the current startup artifact.');
      expect(started.toolInvocations[0].result).toMatchObject({ success: true });
      await waitUntil(() => oldPlannerBlocked, 'the current Planner invocation');
      expect(oldPlannerCalls).toBe(2);
      expect(requestedMaxTokens.get('planner')).toBe(512);
      expect(app.server.runtimeApplication.cardStore.read('project')?.lifecycle.status).toBe(
        'running',
      );
      const stopped = await api(app, '/api/runtime/stop-project', { method: 'POST' });
      expect(stopped.status).toBe(200);
      await waitUntil(() => oldPlannerRequestClosed, 'the stopped provider request to close');
      expect(app.server.runtimeApplication.runtimeApi.getStatus().status).toBe('stopped');
      expect(app.server.runtimeApplication.cardStore.read('project')?.lifecycle.status).toBe(
        'running',
      );
      await stop(app);
      app = null;

      app = await start(root);
      const restartedGraphs = await api(app, '/api/debug/graphs');
      expect(
        restartedGraphs.body.graphs
          .find((graph: any) => graph.card_type === 'project')
          .nodes.find((node: any) => node.node_id === 'recover').execution.model.route,
      ).toBe('executor');
      await submitAnalystStep(7, 'Recover and start the stopped project.');
      await waitUntil(
        () => app!.server.runtimeApplication.runtimeApi.getStatus().status === 'stopped',
        'recovered workflow completion',
      );

      expect(recoveryPlannerCalls).toBe(5);
      expect(executorCalls).toBe(5);
      expect(reviewerCalls).toBe(4);
      expect(rootStatusClosedBeforeReview).toBe(true);
      const activation = JSON.parse(activationToolResult);
      expect(activation).toMatchObject({
        success: true,
        data: { outcome: 'done' },
      });
      expect(activation.data).not.toHaveProperty('summary');
      expect(activation.data.result).toMatchObject({ node_id: 'execute', summary: 'Promoted executor summary.', executor: { kind: 'agent', agent: 'executor' } });
      expect(activation.data.result.records.map((record: any) => record.name)).toEqual([
        'status.md',
        'review.md',
      ]);
      expect(app.server.runtimeApplication.cardStore.read('card-a')).toMatchObject({
        lifecycle: { status: 'done', result: { summary: 'Promoted executor summary.' } },
      });
      expect(app.server.runtimeApplication.cardStore.read('project')).toMatchObject({
        lifecycle: { status: 'done', result: { summary: 'Root review approved.' } },
      });
      expect(summaryCalls).toBe(3);
      expect(recoverySummaries).toBe(1);
      expect(executorEffects).toEqual([
        'status-write',
        'first-large-read',
        'second-large-read',
        'third-large-read',
      ]);
      expect(summaryRequests[0]!.messages.slice(1)).toEqual(summaryRequests[1]!.messages.slice(1));
      expect(
        summaryRequests[0]!.messages.some((message) =>
          message.content.includes('Unresolved task: finish card-a verification'),
        ),
      ).toBe(true);
      expect(
        summaryRequests[0]!.messages.some((message) =>
          message.content.includes('Constraint: preserve exact admission'),
        ),
      ).toBe(true);
      expect(
        summaryRequests[0]!.messages.some((message) =>
          message.content.includes('record:///status.md?card=card-a'),
        ),
      ).toBe(true);
      expect(
        summaryRequests[0]!.messages.some((message) =>
          message.content.includes('"cardId":"card-a"'),
        ),
      ).toBe(true);
      expect(summaryRequests[1]!.messages[0]!.content).toContain('6000 UTF-8 bytes');
      // Correction regenerates write/A; the furthest endpoint folds only B before C executes.
      expect(summaryExecutorCounts).toEqual([3, 3, 3]);
      expect(summaryCallsBeforeC).toBe(3);
      const originalRows = originalExecutorConversation!.sourceRows;
      expect(originalExecutorConversation!.effectiveCompactedHistory).toBeNull();
      expect(originalRows.some((row) => row.tool_call_id === 'call-303')).toBe(false);
      const writePair = canonicalPair(originalRows, 'call-300');
      const aPair = canonicalPair(originalRows, 'call-301');
      const bPair = canonicalPair(originalRows, 'call-302');
      expect(writePair.name).toBe('write');
      expect(JSON.parse(writePair.arguments)).toEqual({
        path: 'record:///status.md?card=card-a',
        content: 'Ordered child status export.',
      });
      expect(JSON.parse(writePair.result.content).success).toBe(true);
      for (const [pair, path, text] of [
        [aPair, 'a', sourceA],
        [bPair, 'b', sourceB],
      ] as const) {
        expect(pair.name).toBe('read');
        expect(JSON.parse(pair.arguments)).toEqual({
          path: `project:///compaction-source-${path}.txt`,
        });
        expect(JSON.parse(pair.result.content)).toMatchObject({
          success: true,
          data: { content: { content: text } },
        });
      }
      expect(newSummarySource(summaryRequests[0]!)).toEqual([
        ...sourceComponents(writePair),
        ...sourceComponents(aPair),
      ]);
      expect(newSummarySource(summaryRequests[2]!)).toEqual(sourceComponents(bPair));
      expect(newSummarySource(summaryRequests[0]!).find(part => part.source === 'latest-record-observations')).toBeUndefined();
      expect(newSummarySource(summaryRequests[0]!).find(part => part.source.endsWith(':arguments'))!.body).toBe(writePair.arguments);
      expect(writePair.arguments).toContain('Ordered child status export.');
      expect(inheritedHistory(summaryRequests[0]!)).toEqual([]);
      expect(inheritedHistory(summaryRequests[1]!)).toEqual([]);
      expect(inheritedHistory(summaryRequests[2]!)).toEqual([correctedSummary]);
      expect(
        summaryRequests.every((request) =>
          request.messages.every((message) => !message.content.includes(incompleteSummary)),
        ),
      ).toBe(true);
      const published = publishedExecutorSegment!;
      expect(published.entry.version).toBe(2);
      expect(published.genesis).toMatchObject({
        kind: 'compacted_segment_genesis',
        source: { covered_through_message_id: bPair.result.id },
        compaction: { summaryText: finalSummary },
      });
      // Primary admission has already appended its activity row by this HTTP callback.
      expect(
        published.rows.some((row) => row.kind === 'tool_call' || row.kind === 'tool_result'),
      ).toBe(false);
      expectSummaryMarker(publishedExecutorRequest!, finalSummary);
      expect(continuedExecutorSegment!.entry).toEqual(published.entry);
      expect(continuedExecutorSegment!.genesis).toEqual(published.genesis);
      const cPair = canonicalPair(continuedExecutorSegment!.rows, 'call-303');
      expect(cPair.name).toBe('read');
      expect(JSON.parse(cPair.arguments)).toEqual({ path: 'project:///compaction-source-c.txt' });
      expect(JSON.parse(cPair.result.content)).toMatchObject({
        success: true,
        data: { content: { content: sourceC } },
      });
      const cMessages = continuedExecutorRequest!.messages;
      if (evidence) writeFileSync(join(evidence, 'actual-disposable-primary-refine.json'), JSON.stringify({ summaryRequests, publishedExecutorRequest, continuedExecutorRequest }, null, 2));
      const cCalls = cMessages.filter((message) =>
        message.tool_calls?.some((call) => call.id === 'call-303'),
      );
      const cResults = cMessages.filter(
        (message) => message.role === 'tool' && message.tool_call_id === 'call-303',
      );
      expect(cCalls).toHaveLength(1);
      expect(cResults).toHaveLength(1);
      expect(cCalls[0]!.tool_calls).toEqual([
        {
          id: 'call-303',
          type: 'function',
          function: { name: 'read', arguments: cPair.arguments },
        },
      ]);
      expect(cMessages.indexOf(cResults[0]!)).toBe(cMessages.indexOf(cCalls[0]!) + 1);
      expect(cResults[0]!.content).toBe(cPair.result.content);
      const executorConversation = readConversation(root, 'agent:executor:card-a');
      expect(executorConversation.effectiveCompactedHistory?.summaryText).toBe(finalSummary);
      const finalSegment = readCurrentConversationSegment(root, 'agent:executor:card-a')!;
      expect(finalSegment.entry).toEqual(published.entry);
      expect(finalSegment.genesis).toEqual(published.genesis);
      const finalCPair = canonicalPair(finalSegment.rows, 'call-303');
      expect(finalCPair).toEqual(cPair);
      expect(finalCPair.result.content).toBe(cResults[0]!.content);
      expect(JSON.parse(finalCPair.result.content)).toMatchObject({
        success: true,
        data: { content: { content: sourceC } },
      });
      const internalExchanges = readFileSync(
        providerExchangeFile(root, 'agent:executor:card-a'),
        'utf8',
      )
        .trim()
        .split('\n')
        .flatMap(
          (line) =>
            (JSON.parse(line) as { rows: Array<{ type: string; data: { session_id?: string } }> })
              .rows,
        )
        .filter(
          (row) =>
            row.type === 'provider_exchange' &&
            row.data.session_id?.startsWith('internal:compaction-summary:'),
        );
      expect(internalExchanges).toHaveLength(3);
      const beforeRestart = await api(app, '/api/agents/agent%3Aexecutor%3Acard-a/llm-exchange');
      expect(beforeRestart.status).toBe(200);
      expect(beforeRestart.body.session_id).toBe('agent:executor:card-a');
      expect(beforeRestart.body.exchange.status).toBe('ok');
      expect(beforeRestart.body.exchange.model).toBe('executor-model');
      await stop(app);
      app = await start(root);
      const afterRestart = await api(app, '/api/agents/agent%3Aexecutor%3Acard-a/llm-exchange');
      expect(afterRestart).toEqual(beforeRestart);

      expect(offeredTools.get('analyst')).toEqual(
        DEFAULT_SAIVAGE_CONFIG.agents.analyst.capabilities.grants.flatMap((grant) => grant.tools).filter((tool) => tool !== 'view_image'),
      );
      expect(offeredTools.get('planner')).toEqual(
        DEFAULT_SAIVAGE_CONFIG.agents.planner.capabilities.grants.flatMap((grant) => grant.tools).concat('emit_result'),
      );
      expect(offeredTools.get('executor')).toEqual(
        DEFAULT_SAIVAGE_CONFIG.agents.executor.capabilities.grants.flatMap((grant) => grant.tools)
          .filter((tool) => tool !== 'view_image')
          .concat('emit_result'),
      );
      expect(offeredTools.get('reviewer')).toEqual(
        DEFAULT_SAIVAGE_CONFIG.agents.reviewer.capabilities.grants.flatMap((grant) => grant.tools)
          .filter((tool) => tool !== 'view_image')
          .concat('emit_result'),
      );
      expect(offeredTools.get('reviewer')).not.toContain('mcp_tool_call');

      await stop(app);
      app = null;
      expect(runCli(root, 'reset')).toContain('Project reset with a new root project card');
      const postResetInitOutput = runCli(root, 'init');
      expect(postResetInitOutput).toContain(`Project layout already exists at ${root}`);
      expect(postResetInitOutput).toContain('Existing configuration preserved');
      const resetConfig = readFileSync(join(root, '.saivage', 'saivage.yaml'), 'utf8');
      expect(resetConfig).toContain('model_route: executor');
      expect(readCommittedCardCurrent(root, 'project')).toMatchObject({
        kind: 'found',
        value: { card: { lifecycle: { status: 'backlog' } } },
      });
      expect(new CardService(root).readRecordCurrent('project', 'brief.md')).toMatchObject({
        kind: 'found',
        value: { projection: { accepted: { author: { kind: 'runtime', purpose: 'bootstrap' } } } },
      });
    } finally {
      trace('teardown app begin');
      await provider.close(app);
      trace('teardown complete');
    }
  }, 90_000);
});
