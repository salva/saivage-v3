import { describe, expect, it } from '@jest/globals';

import type { ToolInvocationProjectionInput } from '../../src/contracts/tool-invocation-projection.js';
import type { ToolResult } from '../../src/contracts/index.js';
import { toolSucceeded, toolFailed } from '../../src/contracts/index.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { TERMINAL_RESULT_TOOL_NAME } from '../../src/contracts/result-envelope.js';
import { parseConversationSessionId } from '../../src/schemas/index.js';
import { buildRuntimeToolCatalog } from '../../src/tools/runtime-tool-catalog.js';
import { getTreeInputSchema, readWorkspaceInputSchema, viewImageInputSchema, writeWorkspaceInputSchema, editWorkspaceInputSchema, globWorkspaceInputSchema, grepWorkspaceInputSchema, runCommandInputSchema, WebfetchInvocationSchema, skillInputSchema } from '../../src/contracts/index.js';
import {
  KNOWN_TOOL_INVOCATION_NAMES,
  projectToolInvocation,
  projectLiveToolInvocation,
  type KnownToolInvocationName,
} from '../../src/tools/tool-invocation-outbound.js';
import {
  credentialShapedCard,
  OUTBOUND_IDENTITY,
  OUTBOUND_RAW_MARKER,
  OUTBOUND_REDACTED_URL,
  OUTBOUND_TEXT_MARKER,
  OUTBOUND_URL,
} from '../helpers/outbound-identity-fixtures.js';
import { historicalOpaqueToolResults } from '../fixtures/historical-opaque-tool-results.js';

const sessionId = parseConversationSessionId('agent:planner:project');
const sourceInputId = '11111111-1111-4111-8111-111111111111';
const marker = `Authorization: Bearer ${OUTBOUND_RAW_MARKER}`;

it('projects the Webfetch URL and save location independently of admission in complete and retained calls', () => {
  const siblings = {
    read_mode: 'not-a-mode',
    save_as: 'record:///brief.md?card=project',
    note: 'Independent apiKey: inert-webfetch-value example',
  };
  for (const [url, expected] of [
    ['https://reader:inert-webfetch-value@example.test/path?mode=private#hidden', 'https://%5BREDACTED%5D:%5BREDACTED%5D@example.test/path?[REDACTED]'],
    ['not a URL with inert-webfetch-value', '[INVALID_URL]'],
    [{ unexpected: 'inert-webfetch-value' }, '[REDACTED]'],
  ] as const) {
    const args = { ...siblings, url };
    const expectedArgs = { ...siblings, url: expected };
    const result = { success: false as const, error: 'Rejected' };
    const complete = { shape: 'complete' as const, identity: identity('webfetch'), arguments: args, result };
    expect(projectLiveToolInvocation(complete)).toEqual({ ...complete, arguments: expectedArgs });
    expect(projectToolInvocation(complete)).toEqual({ ...complete, arguments: expectedArgs });
    const retained = { shape: 'call-row' as const, identity: callIdentity('webfetch'), arguments: JSON.stringify(args) };
    expect(projectToolInvocation(retained)).toEqual({ ...retained, arguments: JSON.stringify(expectedArgs) });
  }
});

it.each([
  ['webfetch', '[Invalid Webfetch input suppressed]'],
  ['resolve_workspace_url', '[Invalid workspace URL input suppressed]'],
  ['mcp_server_register', '[Invalid MCP connection input suppressed]'],
  ['mcp_server_replace', '[Invalid MCP connection input suppressed]'],
])('omits nonobject and broken %s argument containers without exposing their contents', (toolName, expected) => {
  for (const value of ['inert-private-argument', ['inert-private-argument'], null]) {
    const complete = { shape: 'complete' as const, identity: identity(toolName), arguments: value, result: { success: false as const, error: 'Rejected' } };
    expect(projectLiveToolInvocation(complete)).toEqual({ ...complete, arguments: expected });
    const retained = { shape: 'call-row' as const, identity: callIdentity(toolName), arguments: JSON.stringify(value) };
    expect(projectToolInvocation(retained)).toEqual({ ...retained, arguments: expected });
  }
  const broken = { shape: 'call-row' as const, identity: callIdentity(toolName), arguments: '{"connection":"inert-private-argument"' };
  expect(projectToolInvocation(broken)).toEqual({ ...broken, arguments: expected });
});

it('projects only the resolver URL slot and leaves the observed native path exact', () => {
  const toolName = 'resolve_workspace_url';
  const sentinel = 'synthetic-workspace-private-component';
  const locator = 'cardwork:///project/public/space%20%2A%3F%23%25.txt';
  const directory = '/fixture/private path';
  const result = { success: true as const, data: { kind: 'file', path: `${directory}/space *?#%.txt`, directory } };
  const omitted = { url: '[OMITTED_WORKSPACE_URL]' };
  for (const [args, expected] of [
    [{ url: locator }, { url: locator }],
    [{ url: `https://fixture:${sentinel}@example.test/?q=${sentinel}#${sentinel}` }, omitted],
    [{ url: `record:///brief.md?${sentinel}` }, omitted],
    [{ url: `project:///${sentinel}%ZZ` }, omitted],
    [{ url: { nested: sentinel } }, omitted],
    [{ url: locator, [sentinel]: true }, '[Invalid workspace URL input suppressed]'],
    [{ [sentinel]: locator }, '[Invalid workspace URL input suppressed]'],
  ] as const) {
    const complete = { shape: 'complete' as const, identity: identity(toolName), arguments: args, result };
    for (const output of [projectToolInvocation(complete), projectLiveToolInvocation(complete)])
      expect(output).toEqual({ ...complete, arguments: expected });
    const call = { shape: 'call-row' as const, identity: callIdentity(toolName), arguments: JSON.stringify(args) };
    const projected = projectToolInvocation(call);
    expect(projected).toEqual({ ...call, arguments: typeof expected === 'string' ? expected : JSON.stringify(expected) });
    expect(JSON.stringify(projected)).not.toContain(sentinel);
  }
});

it('still projects cardwork call locations separately from an exact settled result receipt', () => {
  const input: ToolInvocationProjectionInput = {
    shape: 'complete',
    identity: { sessionId, sourceInputId, toolCallId: 'cardwork-write', toolName: 'write' },
    arguments: { path: 'cardwork:///project/public/tok_example_fixture.ts', content: 'fixture' },
    result: settleToolActionOutcome(toolSucceeded({
      destination_kind: 'cardwork_url', target: 'cardwork:///project/public/case%253F.ts', bytes: 7, written: true,
    })).providerResult,
  };
  for (const project of [projectToolInvocation, projectLiveToolInvocation]) {
    const output = project(input);
    expect(output.arguments).toEqual(input.arguments);
    expect(output.result).toEqual(input.result);
  }
});

it.each(['mcp_server_register', 'mcp_server_replace'])('suppresses malformed %s connection input before live or historical presentation', toolName => {
  const identity = { sessionId, sourceInputId, toolCallId: 'malformed-connection', toolName, startedAt: '2026-11-11T00:00:00.000Z' };
  for (const argumentsValue of [
    '{"connection":{"env":{"CUSTOM":"opaque-private-env"}',
    JSON.stringify({ serverName: 'peer', connection: [{ env: { CUSTOM: 'opaque-private-env' } }] }),
    JSON.stringify({ serverName: 'peer', connection: { transport: 'stdio', env: 'opaque-private-env' } }),
  ]) {
    const input: ToolInvocationProjectionInput = { shape: 'call-row', identity, arguments: argumentsValue };
    const historical = projectToolInvocation(input);
    expect(JSON.stringify(historical)).not.toContain('opaque-private-env');
    expect(projectToolInvocation(historical)).toEqual(historical);
    let argumentsObject: unknown;
    try { argumentsObject = JSON.parse(argumentsValue); } catch { argumentsObject = argumentsValue; }
    const live = projectLiveToolInvocation({ shape: 'complete', identity, arguments: argumentsObject, result: { success: false, error: 'Invalid input' } });
    expect(JSON.stringify(live)).not.toContain('opaque-private-env');
    expect(projectLiveToolInvocation(live)).toEqual(live);
  }
});

it('projects historical and current opaque Start results without reclassifying history', () => {
  for (const result of [
    { success: true, data: { started: true, historical_field: marker } },
    { success: false, error: 'old refusal', data: { started: false } },
    { success: false, error: 'Prior effects unknown', data: { outcome_unknown: true } },
    { success: false, error: 'Root failed', data: { started: false, refusal: { reason: 'root_not_startable', card_id: 'project', card_status: 'failed' }, note: marker } },
  ] as ToolResult[]) {
    const projected = projectToolInvocation({ shape: 'complete', identity: { sessionId, sourceInputId, toolCallId: 'old-start', toolName: 'start_project' }, arguments: {}, result });
    expect(projected.result).toEqual(result);
    expect(projectToolInvocation(projected)).toEqual(projected);
  }
});

it('keeps historical old/new session queries and nested observational data opaque to current admission', () => {
  for (const args of [
    { session_id: sessionId, last_n: 1 },
    { session_id: sessionId, section: 'context' },
    { session_id: sessionId, section: 'diagnostics', last_n: 1 },
    { session_id: sessionId, section: 'message', message_id: 'exact-message' },
    { session_id: sessionId, section: 'historical-unrecognized-query', opaque: { prior: true } },
  ]) {
    const data = { opaque_old_wrapper: { messages: { items: [{ content: '{"nested":"unchanged"}' }] } }, diagnostics: { items: [{ message_id: 'exact-message', preview: 'safe text', unknown_historical_field: { retained: true } }] }, nested: { success: true, data: { message: { items: [] } } } };
    const projected = projectToolInvocation({ shape: 'complete', identity: { sessionId, sourceInputId, toolCallId: 'historical-query', toolName: 'read_agent_session' }, arguments: args, result: { success: true, data } });
    expect(projected).toMatchObject({ arguments: args, result: { success: true, data } });
    expect(projectToolInvocation(projected)).toEqual(projected);
  }
});

it('redacts exact-message query text in live and historical call arguments without changing ordinary identities', () => {
  const input: ToolInvocationProjectionInput = { shape: 'complete', identity: { sessionId, sourceInputId, toolCallId: 'exact-query', toolName: 'read_agent_session' }, arguments: { session_id: sessionId, section: 'message', message_id: `id token=${OUTBOUND_RAW_MARKER}` }, result: { success: false, error: 'not found' } };
  const historical = projectToolInvocation(input);
  const live = projectLiveToolInvocation(input);
  expect(historical).toEqual(live);
  expect(historical.arguments).toEqual(input.arguments);
  expect(projectToolInvocation(historical)).toEqual(historical);
});

const validArguments: Record<KnownToolInvocationName, unknown> = {
  mcp_server_set_scope: { serverName: 'one', policy: { controllerCardId: 'project', exposure: 'subtree' } },
  checkpoint_source: {},
  code_quality_javascript_eslint: {},
  code_quality_typescript_eslint: {},
  code_quality_python_ruff: {},
  list_observed_collections: {},
  query_observed_collections: { collections: ['docs'], query: 'request cancellation', intent: 'balanced', limit: 20 },
  view_image: { path: 'screen.png' },
  create_card: { type: 'code', title: marker, bootstrap_content: marker },
  cancel_card: { cardId: 'card-a', reason: marker },
  delete_card: { ids: ['card-a'] },
  reopen_card: { cardId: 'card-a' },
  restart_child_conversation: { card_id: 'card-a', agent_name: 'design-reviewer' },
  queue_notification: { card_id: 'card-a', kind: 'tok_primary', body: marker, urgency: 'normal' },
  get_status: {}, start_project: {}, pause_runtime: {}, resume_runtime: {}, stop_project: {}, restart_server: {},
  navigate_workspace: { target: { kind: 'card', id: 'tok_primary', refinement: marker } },
  navigate_back: {}, show_config: {},
  reconfigure: { action: 'set_server_setting', key: 'host', value: 'tok_primary' },
  read_runtime_events: { limit: 1, kind: 'runtime_diagnostic' },
  read_runtime_errors: { limit: 1 },
  read_control_actions: { limit: 1, since: '2026-07-22T10:00:00.000Z' },
  list_processes_tool: { status: 'running', cardId: 'card-a' },
  list_agent_sessions: {}, read_agent_session: { session_id: 'agent:planner:project', section: 'messages', last_n: 1 },
  list_cards: { parent: OUTBOUND_IDENTITY }, get_card: { id: 'card-a', section: 'summary' }, get_tree: { rootId: 'card-a', depth: 2 },
  list_card_versions: { card_id: 'card-a' },
  get_card_version: { card_id: 'card-a', version: 1, section: 'summary' },
  diff_card_versions: { card_id: 'card-a', from_version: 1, to_version: 2 },
  read_record_version: { card_id: 'card-a', record_name: 'status.md', version: 1, byte_offset: 0 },
  read: { path: 'project:///notes', position: { kind: 'text', byte_offset: 0 } },
  resolve_workspace_url: { url: 'project:///space%20%23notes' },
  write: { path: 'project:///notes', content: marker },
  edit: { path: 'project:///notes', old_string: marker, new_string: marker, replace_all: false },
  glob: { directory: 'project:///', pattern: marker, max_results: 1 },
  grep: { path: 'project:///', pattern: marker, include: '*.ts', max_results: 1 },
  apply_patch: { patch: marker },
  run_command: { command: marker, cwd: 'project:///', timeout_ms: 1, wait: false },
  wait_process: { process_id: 'tok_primary', timeout_ms: 1 },
  kill_process: { process_id: 'tok_primary' },
  websearch: { query: marker, max_results: 1 },
  webfetch: {
    url: OUTBOUND_URL,
    read_mode: 'text',
    metadata_only: false,
    max_bytes: 123,
    max_inline_bytes: 45,
    save_as: 'record:///brief.md?card=project',
  },
  skill: { name: 'tok_primary' },
  mcp_tool_call: { serverName: 'ghu_server',
    bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222', toolName: 'rt_tool', args: { apiKey: OUTBOUND_RAW_MARKER, identity: 'stable_value' },
  },
  mcp_server_register: {
    serverName: 'ghu_server',
    connection: { transport: 'stdio', command: 'node', env: { CUSTOM: OUTBOUND_RAW_MARKER } },
  },
  mcp_server_unregister: { serverName: 'ghu_server' },
  mcp_server_replace: {
    serverName: 'ghu_server',
    connection: { transport: 'stdio', command: 'node', env: { CUSTOM: OUTBOUND_RAW_MARKER } },
  },
  mcp_servers: { serverName: 'ghu_server' },
  mcp_tools: { serverName: 'ghu_server', toolName: 'rt_tool' },
  mcp_catalog_refresh: { serverName: 'ghu_server', bindingId: '11111111-1111-4111-8111-111111111111' },
  mcp_server_control: { serverName: 'ghu_server', action: 'start' },
  edit_card: { card_id: 'card-a', title: marker },
  activate_card: { card_id: 'card-a', instructions: marker },
  emit_result: { outcome: 'tok_primary', summary: marker },
};

describe('projectToolInvocation known identity inventory', () => {
  it('projects exact restart selections and keeps rejected pairs and malformed calls distinct', () => {
    const name = 'restart_child_conversation';
    const args = { card_id: 'card-a', agent_name: 'design-reviewer' };
    const data = { ...args, session_id: 'agent:design-reviewer:card-a', previous_segment_id: 'old',
      previous_segment_version: 3, segment_id: 'new', segment_version: 4 };
    for (const pair of [
      { arguments: args, result: { success: true as const, data } },
      { arguments: { card_id: 'card-a' }, result: { success: false as const, error: 'Rejected' } },
    ]) {
      const input = { shape: 'complete' as const, identity: identity(name), ...pair };
      expect(projectToolInvocation(input)).toEqual(input);
      expect(projectLiveToolInvocation(input)).toEqual(input);
    }
    const invalid = { shape: 'call-row' as const, identity: callIdentity(name), arguments: '{"agent_name":' };
    expect(projectToolInvocation(invalid)).toEqual(invalid);
  });
  it.each(['code_quality_javascript_eslint', 'code_quality_typescript_eslint', 'code_quality_python_ruff'] as const)(
    'preserves empty %s requests, evidence links and exact report/diagnostic text', (toolName) => {
      const path = 'work:///quality/11111111-1111-4111-8111-111111111111/findings.json';
      for (const success of [true, false]) {
        const data = {
          outcome: success ? 'findings' : 'analysis_failed',
          report: `Shown findings:1; omitted findings:2. ${marker}`,
          diagnostic: marker,
          values: { finding_count: 3, coverage_complete: success },
          artifacts: [{ path, size_bytes: 1200 }],
        };
        const result: ToolResult = success
          ? { success: true, data }
          : { success: false, error: marker, data };
        const before = JSON.stringify(result);
        const input = { shape: 'complete' as const, identity: identity(toolName), arguments: {}, result };
        // AnalystSession supplies settled.providerResult to the live route.
        const settled = settleToolActionOutcome(success ? toolSucceeded(data) : toolFailed(marker, data));
        expect(settled.providerResult).toEqual(result);
        expect(settled.settledResultBytes).toContain('omitted findings:2');
        expect(settled.settledResultBytes).toContain(path);
        for (const projected of [projectToolInvocation(input), projectLiveToolInvocation({ ...input, result: settled.providerResult })]) {
          expect(projected).toMatchObject({ arguments: {}, result: { success, data: {
            values: { finding_count: 3, coverage_complete: success }, artifacts: [{ path, size_bytes: 1200 }],
          } } });
          expect(projected.result).toEqual(result);
        }
        const retained = projectToolInvocation({ shape: 'result-row', identity: identity(toolName), result });
        expect(retained.result).toEqual(result);
        expect(JSON.stringify(retained)).toContain(path);
        expect(JSON.stringify(result)).toBe(before);
      }
      const call = projectToolInvocation({ shape: 'call-row', identity: callIdentity(toolName), arguments: '{}' });
      if (call.shape !== 'call-row') throw new Error('Unexpected call projection shape.');
      expect(JSON.parse(call.arguments)).toEqual({});
    },
  );
  it('projects observed query canaries through live and retained argument surfaces without exposing private native facts', () => {
    const args={collections:['docs'],query:`Locate Authorization: Bearer ${OUTBOUND_RAW_MARKER}`,intent:'balanced',limit:20};
    const input={shape:'complete' as const,identity:identity('query_observed_collections'),arguments:args,result:{success:true as const,data:{collections:[],hits:[],coverage:{exhaustive:false}}}};
    for(const projected of [projectToolInvocation(input),projectLiveToolInvocation(input)]) {
      expect(projected.arguments).toEqual(args);
      expect(JSON.stringify(projected)).toContain('query_observed_collections');
      expect(JSON.stringify(projected)).toContain('exhaustive');
    }
  });
  it.each(['mcp_server_register', 'mcp_server_replace'])('suppresses %s connection secrets despite invalid siblings in live and historical projections', toolName => {
    for (const env of [{ CUSTOM: 'opaque-environment-canary' }, ['opaque-environment-canary'], 'opaque-environment-canary']) {
      const args = { serverName: 'one', connection: { transport: 'stdio', command: 'node token=command-canary', args: ['token=argument-canary'], url: 'https://user:password-canary@host.invalid/?token=query-canary', env, extra: true } };
      for (const result of [{ success: true as const, data: { replaced: true, status: 'stopped' } }, { success: false as const, error: 'Invalid MCP connection.' }]) {
        const complete = { shape: 'complete' as const, identity: identity(toolName), arguments: args, result };
        const historical = { shape: 'call-row' as const, identity: callIdentity(toolName), arguments: JSON.stringify(args) };
        for (const projected of [projectToolInvocation(complete), projectLiveToolInvocation(complete), projectToolInvocation(historical)]) {
          const text = JSON.stringify(projected);
          for (const secret of ['opaque-environment-canary', 'password-canary', 'query-canary']) expect(text).not.toContain(secret);
          for (const ordinary of ['command-canary', 'argument-canary']) expect(text).toContain(ordinary);
        }
      }
    }
  });

  it.each([
    { submitted: { rootId: 'project' }, admitted: { rootId: 'project', depth: 3 } },
    { submitted: { rootId: 'project', depth: 2 }, admitted: { rootId: 'project', depth: 2 } },
  ])('shows the submitted tree options ($submitted) without applying the execution schema', ({ submitted, admitted }) => {
    const completeInput = {
      shape: 'complete' as const,
      identity: identity('get_tree'),
      arguments: { ...submitted },
      result: { success: false as const, error: 'Synthetic rejection' },
    };
    const retainedCall = {
      shape: 'call-row' as const,
      identity: callIdentity('get_tree'),
      arguments: JSON.stringify(submitted, null, 2),
    };
    const before = JSON.stringify({ completeInput, retainedCall });
    expect(getTreeInputSchema.parse(completeInput.arguments)).toStrictEqual(admitted);

    for (const projected of [projectLiveToolInvocation(completeInput), projectToolInvocation(completeInput)]) {
      expect(projected).toStrictEqual({ ...completeInput, identity: identity('get_tree'), arguments: submitted });
    }
    const projectedCall = projectToolInvocation(retainedCall);
    if (projectedCall.shape !== 'call-row') throw new Error('Unexpected call projection shape.');
    expect(projectedCall).toStrictEqual({ ...retainedCall, identity: callIdentity('get_tree'), arguments: JSON.stringify(submitted) });
    expect(JSON.stringify({ completeInput, retainedCall })).toBe(before);
  });

  const locations = [
    ['read', 'path', readWorkspaceInputSchema],
    ['view_image', 'path', viewImageInputSchema],
    ['write', 'path', writeWorkspaceInputSchema],
    ['edit', 'path', editWorkspaceInputSchema],
    ['glob', 'directory', globWorkspaceInputSchema],
    ['grep', 'path', grepWorkspaceInputSchema],
    ['run_command', 'cwd', runCommandInputSchema],
    ['webfetch', 'save_as', WebfetchInvocationSchema],
  ] as const;

  it.each(locations)('preserves %s location spelling independently of outcome and call shape', (toolName, key, schema) => {
    for (const location of [
      'https://example.invalid/report?access_token=SYNTHETIC_PATH_CANARY',
      'tmp/access_token=SYNTHETIC_PATH_CANARY FINAL-PATH-Z',
      'record:///status.md?card=project&v=1&access_token=SYNTHETIC_PATH_CANARY',
      'work:///tmp/access_token=SYNTHETIC_PATH_CANARY FINAL-PATH-Z',
    ]) {
      const args = { ...(validArguments[toolName] as object), [key]: location };
      expect(schema.safeParse(args).success).toBe(true);
      const before = JSON.stringify(args);
      const expected = toolName === 'webfetch' ? { ...args, url: OUTBOUND_REDACTED_URL } : args;
      for (const result of [{ success: false as const, error: 'Synthetic rejection' }, { success: true as const, data: null }]) {
        const input = { shape: 'complete' as const, identity: identity(toolName), arguments: args, result };
        expect(projectToolInvocation(input)).toEqual({ ...input, arguments: expected });
        expect(projectLiveToolInvocation(input)).toEqual({ ...input, arguments: expected });
      }
      const call = projectToolInvocation({ shape: 'call-row', identity: callIdentity(toolName), arguments: before });
      if (call.shape !== 'call-row') throw new Error('unexpected shape');
      expect(JSON.parse(call.arguments)).toEqual(expected);
      expect(call).not.toHaveProperty('result');
      expect(JSON.stringify(args)).toBe(before);
    }
  });

  it.each(locations)('preserves safe %s locations, spelling and all options', (toolName, key, schema) => {
    for (const location of [
      'record:///status.md?card=project&v=1', 'record:///sk-notes.md?card=project&v=1',
      'record:///sk-notes.md?card=%70roject&v=1',
      'work:///tmp/stash/webfetch-1720000000000-0123456789abcdef.txt', 'docs/notes.md',
    ]) {
      const args = { ...(validArguments[toolName] as object), [key]: location };
      expect(schema.safeParse(args).success).toBe(true);
      const projected = projectLiveToolInvocation({ shape: 'complete', identity: identity(toolName), arguments: args, result: { success: false, error: 'Synthetic rejection' } });
      expect(projected.arguments).toEqual(toolName === 'webfetch' ? { ...args, url: OUTBOUND_REDACTED_URL } : args);
    }
    if (['grep', 'run_command', 'webfetch'].includes(toolName)) {
      const args = { ...(validArguments[toolName] as Record<string, unknown>) };
      delete args[key];
      expect(schema.safeParse(args).success).toBe(true);
      expect(projectLiveToolInvocation({ shape: 'complete', identity: identity(toolName), arguments: args, result: { success: true } }).arguments).not.toHaveProperty(key);
    }
  });

  it('preserves exact skill lookup names and optional absence', () => {
    for (const name of ['tok_primary', 'sk-notes', 'access_token=SYNTHETIC_PATH_CANARY FINAL-KEY-Z', 'https://example.invalid/?access_token=SYNTHETIC_PATH_CANARY']) {
      const args = skillInputSchema.parse({ name });
      const input = { shape: 'complete' as const, identity: identity('skill'), arguments: args, result: { success: false as const, error: 'Synthetic missing skill' } };
      expect(projectLiveToolInvocation(input).arguments).toEqual(args);
      expect(projectToolInvocation(input)).toMatchObject({ arguments: args });
      const call = projectToolInvocation({ shape: 'call-row', identity: callIdentity('skill'), arguments: JSON.stringify(args) });
      if (call.shape !== 'call-row') throw new Error('unexpected shape');
      expect(JSON.parse(call.arguments)).toEqual(args);
    }
    expect(projectLiveToolInvocation({ shape: 'complete', identity: identity('skill'), arguments: skillInputSchema.parse({}), result: { success: true } }).arguments).toEqual({});
  });

  it('leaves rejected read suggestions unchanged without admitting them as locators', () => {
    for (const path of ['work:///tmp/sk-SYNTHETIC_PATH_CANARY', 'record:///sk-SYNTHETIC_PATH_CANARY?card=not-a-card', 'tmp/sk-SYNTHETIC_PATH_CANARY']) {
      const args = readWorkspaceInputSchema.parse({ path });
      const projected = projectLiveToolInvocation({ shape: 'complete', identity: identity('read'), arguments: args, result: { success: false, error: 'Synthetic rejection' } });
      expect(projected.arguments).toEqual(args);
      expect(args.path).toBe(path);
    }
  });

  it('keeps the scoped path, nested line continuation and numbered observation exact across read projections', () => {
    const args = readWorkspaceInputSchema.parse({
      path: 'work:///stash/source%23.txt',
      position: { kind: 'lines', start_line: 20, end_line: 30, page: { item_index: 1, item_byte_offset: 0 } },
    });
    const result = { success: true as const, data: { path: args.path, lines: {
      total: 2, returned: 1, position: { item_index: 1, item_byte_offset: 0 }, next: null, items: [{ line: 21, text: 'α\rliteral' }],
    } } };
    const complete = { shape: 'complete' as const, identity: identity('read'), arguments: args, result };
    expect(projectLiveToolInvocation(complete)).toMatchObject({ arguments: args, result });
    expect(projectToolInvocation(complete)).toMatchObject({ arguments: args, result });
    const call = projectToolInvocation({ shape: 'call-row', identity: callIdentity('read'), arguments: JSON.stringify(args) });
    if (call.shape !== 'call-row') throw new Error('unexpected shape');
    expect(JSON.parse(call.arguments)).toEqual(args);
  });

  it('matches the runtime catalog plus the generated terminal tool and every name reaches complete, call-row, and result-row', () => {
    const catalogNames = new Set(Array.from(buildRuntimeToolCatalog().values(), ({ binder }) => binder.name));
    const expectedNames = new Set([...catalogNames, TERMINAL_RESULT_TOOL_NAME]);
    expect([...KNOWN_TOOL_INVOCATION_NAMES].sort()).toEqual([...expectedNames].sort());
    expect(new Set(KNOWN_TOOL_INVOCATION_NAMES).size).toBe(KNOWN_TOOL_INVOCATION_NAMES.length);
    expect(Object.keys(validArguments).sort()).toEqual([...KNOWN_TOOL_INVOCATION_NAMES].sort());

    for (const toolName of KNOWN_TOOL_INVOCATION_NAMES) {
      const complete = projectToolInvocation({ shape: 'complete', identity: identity(toolName), arguments: validArguments[toolName], result: { success: false, error: marker } });
      expect(complete).toMatchObject({ shape: 'complete', identity: identity(toolName), result: { success: false } });
      expect(complete.result).toEqual({ success: false, error: marker });

      const call = projectToolInvocation({ shape: 'call-row', identity: callIdentity(toolName), arguments: JSON.stringify(validArguments[toolName]) });
      expect(call).toMatchObject({ shape: 'call-row', identity: callIdentity(toolName) });
      expect(call).not.toHaveProperty('result');

      const result = projectToolInvocation({ shape: 'result-row', identity: identity(toolName), result: { success: false, error: marker } });
      expect(result).toMatchObject({ shape: 'result-row', identity: identity(toolName), result: { success: false } });
      expect(result).not.toHaveProperty('arguments');
      expect(result.result).toEqual({ success: false, error: marker });
    }
  });

  it('preserves structural identities, both reopen vocabularies, and the private URL projection', () => {
    expect(complete('list_cards').arguments).toEqual({ parent: OUTBOUND_IDENTITY });
    expect(complete('reopen_card').arguments).toEqual({ cardId: 'card-a' });
    const analystReopenCall = projectToolInvocation({ shape: 'call-row', identity: callIdentity('reopen_card'), arguments: JSON.stringify({ cardId: 'card-a' }) });
    expect(JSON.parse((analystReopenCall as Extract<ToolInvocationProjectionInput, { shape: 'call-row' }>).arguments)).toEqual({ cardId: 'card-a' });
    const plannerReopen = projectToolInvocation({ shape: 'complete', identity: identity('reopen_card'), arguments: { card_id: 'card-b' }, result: { success: true, data: { card_id: 'card-b', status: 'changed' } } });
    expect(plannerReopen).toMatchObject({ arguments: { card_id: 'card-b' }, result: { success: true, data: { card_id: 'card-b', status: 'changed' } } });
    const plannerReopenCall = projectToolInvocation({ shape: 'call-row', identity: callIdentity('reopen_card'), arguments: JSON.stringify({ card_id: 'card-b' }) });
    expect(JSON.parse((plannerReopenCall as Extract<ToolInvocationProjectionInput, { shape: 'call-row' }>).arguments)).toEqual({ card_id: 'card-b' });
    expect(complete('reconfigure').arguments).toEqual({ action: 'set_server_setting', key: 'host', value: 'tok_primary' });
    for (const name of ['create_card', 'write', 'run_command'] as const)
      expect(complete(name).arguments).toEqual(validArguments[name]);
    expect(complete('webfetch').arguments).toEqual({
      url: OUTBOUND_REDACTED_URL,
      read_mode: 'text',
      metadata_only: false,
      max_bytes: 123,
      max_inline_bytes: 45,
      save_as: 'record:///brief.md?card=project',
    });
    expect(complete('mcp_tool_call').arguments).toEqual({ serverName: 'ghu_server',
      bindingId: '11111111-1111-4111-8111-111111111111', catalogId: '22222222-2222-4222-8222-222222222222', toolName: 'rt_tool', args: { apiKey: OUTBOUND_RAW_MARKER, identity: 'stable_value' } });
    expect(complete('emit_result').arguments).toMatchObject({ outcome: 'tok_primary' });
    expect(complete('emit_result').arguments).toEqual(validArguments.emit_result);
  });

  it('preserves reconfigure action/key/value arguments without rewriting identities', () => {
    const cases = [
      { action: 'set_agent_model_route', agent: 'executor', model_route: 'executor' },
      { action: 'set_model_failover', for_model: 'sk-model', ordered_failover_models: ['tok_primary'] },
      { action: 'set_server_setting', key: 'port', value: 8080 },
      { action: 'set_server_setting', key: 'host', value: 'tok_primary' },
    ];
    for (const argumentsValue of cases) {
      const projected = projectToolInvocation({ shape: 'complete', identity: identity('reconfigure'), arguments: argumentsValue, result: { success: false, error: marker } });
      expect(projected.shape).toBe('complete');
      if (projected.shape !== 'complete') throw new Error('unexpected shape');
      expect(projected.arguments).toEqual(argumentsValue);
    }
    expect(cases.map(({ action }) => action)).toEqual(['set_agent_model_route', 'set_model_failover', 'set_server_setting', 'set_server_setting']);
  });

  it('keeps unsupported strings, malformed JSON, and invalid parsed calls readable on distinct paths', () => {
    const unsupportedArguments = '{ "apiKey": "synthetic-secret-value", "id": "stable_value" }';
    const unsupported = projectToolInvocation({ shape: 'call-row', identity: callIdentity('future_tool'), arguments: unsupportedArguments });
    expect(unsupported.arguments).toBe(unsupportedArguments);

    const ordinaryArguments = { rootId: 'project', depth: 'invalid' };
    expect(getTreeInputSchema.safeParse(ordinaryArguments).success).toBe(false);
    const ordinaryCall = { shape: 'call-row' as const, identity: callIdentity('get_tree'), arguments: JSON.stringify(ordinaryArguments, null, 2) };
    expect(projectToolInvocation(ordinaryCall)).toEqual({ ...ordinaryCall, arguments: JSON.stringify(ordinaryArguments) });
    const brokenOrdinaryCall = { ...ordinaryCall, arguments: '{ "rootId":' };
    expect(projectToolInvocation(brokenOrdinaryCall)).toEqual(brokenOrdinaryCall);

    const malformed = projectToolInvocation({ shape: 'call-row', identity: callIdentity('webfetch'), arguments: `{${marker}` });
    expect((malformed as Extract<ToolInvocationProjectionInput, { shape: 'call-row' }>).arguments).toBe('[Invalid Webfetch input suppressed]');

    const invalidPrivate = projectToolInvocation({ shape: 'call-row', identity: callIdentity('webfetch'), arguments: JSON.stringify({ apiKey: 'synthetic-secret-value', unexpected: 'stable_value' }) });
    expect(JSON.parse((invalidPrivate as Extract<ToolInvocationProjectionInput, { shape: 'call-row' }>).arguments)).toEqual({ apiKey: 'synthetic-secret-value', unexpected: 'stable_value' });
    for (const projected of [unsupported, malformed, invalidPrivate]) expect(projected).not.toHaveProperty('result');
  });

  it('projects every result as opaque data and invents neither calls nor arguments', () => {
    // Historical opaque data, not a result produced by the current Webfetch schema.
    const webfetch = projectToolInvocation({
      shape: 'result-row', identity: identity('webfetch'),
      result: { success: true, data: { kind: 'text', redacted_url: 'https://tok_primary.example/path?[REDACTED]', status: 200, headers: { etag: 'tok_primary' }, head: 'token=[REDACTED]', head_utf8_bytes: 16, redacted_text_utf8_bytes: 16, fetched_text_utf8_bytes: 42, head_complete: true, fetch_truncated: false, opaque_extension: { apiKey: OUTBOUND_RAW_MARKER, identity: 'stable_value' } } },
    });
    expect(webfetch).toMatchObject({ result: { success: true, data: { head: 'token=[REDACTED]', head_utf8_bytes: 16, redacted_text_utf8_bytes: 16, fetched_text_utf8_bytes: 42, head_complete: true, fetch_truncated: false, opaque_extension: { apiKey: OUTBOUND_RAW_MARKER, identity: 'stable_value' } } } });
    expect(JSON.stringify(webfetch)).not.toContain('synthetic-secret-value');
    expect(webfetch).not.toHaveProperty('arguments');

    const mcp = projectToolInvocation({ shape: 'result-row', identity: identity('mcp_tool_call'), result: { success: true, data: { result: { structuredContent: { apiKey: 'synthetic-secret-value', id: 'stable_value' } } } } });
    expect(mcp).toMatchObject({ result: { success: true, data: { result: { structuredContent: { apiKey: 'synthetic-secret-value', id: 'stable_value' } } } } });

    const terminalFailure = projectToolInvocation({ shape: 'result-row', identity: identity('emit_result'), result: { success: false, error: marker, data: { apiKey: 'synthetic-secret-value', reason: 'stable_value' } } });
    expect(terminalFailure).toMatchObject({ result: { success: false, error: marker, data: { apiKey: 'synthetic-secret-value', reason: 'stable_value' } } });

    const workspace = projectToolInvocation({ shape: 'result-row', identity: identity('read'), result: { success: true, data: { path: 'project:///tok_primary', content: marker, total_lines: 1, truncated: false } } });
    expect(workspace).toMatchObject({ result: { success: true, data: { path: 'project:///tok_primary', content: marker } } });
    expect(JSON.stringify(workspace)).not.toContain('synthetic-secret-value');
  });

  it('accepts historical Analyst arrays, bounded wrappers, and emit_result payloads without named-shape interpretation', () => {
    for (const fixture of historicalOpaqueToolResults) {
      const projected = projectToolInvocation({
        shape: 'result-row',
        identity: identity(fixture.toolName),
        result: fixture.result,
      });
      expect(projected.shape).toBe('result-row');
      expect(projected).not.toHaveProperty('arguments');
      expect(projected.result).toEqual(fixture.result);
      expect(Array.isArray((projected as Extract<ToolInvocationProjectionInput, { shape: 'result-row' }>).result.data)).toBe(Array.isArray(fixture.result.data));
      if (fixture.toolName === 'glob' || fixture.toolName === 'grep') {
        const originalHex = JSON.stringify(fixture.result).match(/"content_hex":"([0-9a-f]+)"/u)?.[1];
        const projectedHex = JSON.stringify(projected).match(/"content_hex":"([0-9a-f]+)"/u)?.[1];
        expect(projectedHex).toBe(originalHex);
      }
    }
  });

  it('preserves the same opaque data for known and unknown result identities', () => {
    const data = { apiKey: OUTBOUND_RAW_MARKER, nested: [{ prose: marker, stable: 7 }] };
    const known = projectToolInvocation({ shape: 'result-row', identity: identity('emit_result'), result: { success: false, error: marker, data } });
    const unknown = projectToolInvocation({ shape: 'result-row', identity: identity('future_tool'), result: { success: false, error: marker, data } });
    expect(known).toMatchObject({ result: { success: false, error: marker, data } });
    expect(known.result).toEqual(unknown.result);
  });

  it('keeps the shared parent filter and matching card result exact in every invocation shape', () => {
    const card = credentialShapedCard();
    const completeProjection = projectToolInvocation({
      shape: 'complete', identity: identity('list_cards'), arguments: { parent: OUTBOUND_IDENTITY },
      result: { success: true, data: [card] },
    });
    expect(completeProjection).toMatchObject({
      arguments: { parent: OUTBOUND_IDENTITY },
      result: { success: true, data: [{ id: 'card-token', title: card.title }] },
    });

    const callProjection = projectToolInvocation({
      shape: 'call-row', identity: callIdentity('list_cards'), arguments: JSON.stringify({ parent: OUTBOUND_IDENTITY }),
    });
    expect(JSON.parse((callProjection as Extract<ToolInvocationProjectionInput, { shape: 'call-row' }>).arguments)).toEqual({ parent: OUTBOUND_IDENTITY });
    expect(callProjection).not.toHaveProperty('result');

    const resultProjection = projectToolInvocation({
      shape: 'result-row', identity: identity('list_cards'), result: { success: true, data: [card] },
    });
    expect(resultProjection).toMatchObject({ result: { data: [card] } });
    expect(resultProjection).not.toHaveProperty('arguments');
  });

  it('keeps all rejected call forms shape-independent and never invents the absent side', () => {
    const cases = [
      { toolName: 'unsupported_tok_primary', arguments: { apiKey: OUTBOUND_RAW_MARKER, identity: OUTBOUND_IDENTITY } },
      { toolName: 'webfetch', arguments: { url: { unexpected: OUTBOUND_RAW_MARKER }, note: 'neighbor' } },
    ] as const;
    for (const fixture of cases) {
      const completeProjection = projectToolInvocation({
        shape: 'complete', identity: identity(fixture.toolName), arguments: fixture.arguments,
        result: { success: false, error: OUTBOUND_TEXT_MARKER },
      });
      expect(completeProjection).toMatchObject({ shape: 'complete', identity: { toolName: fixture.toolName }, result: { success: false } });
      const expected = fixture.toolName === 'webfetch' ? { url: '[REDACTED]', note: 'neighbor' } : fixture.arguments;
      expect(completeProjection.arguments).toEqual(expected);

      const callProjection = projectToolInvocation({
        shape: 'call-row', identity: callIdentity(fixture.toolName), arguments: JSON.stringify(fixture.arguments),
      });
      expect(callProjection).not.toHaveProperty('result');
      if (callProjection.shape !== 'call-row') throw new Error('Unexpected call shape.');
      expect(JSON.parse(callProjection.arguments)).toEqual(expected);

      const resultProjection = projectToolInvocation({
        shape: 'result-row', identity: identity(fixture.toolName), result: { success: false, error: OUTBOUND_TEXT_MARKER },
      });
      expect(resultProjection).not.toHaveProperty('arguments');
      expect(resultProjection.result).toEqual({ success: false, error: OUTBOUND_TEXT_MARKER });
    }

    const malformed = projectToolInvocation({
      shape: 'call-row', identity: callIdentity('webfetch'), arguments: `{${OUTBOUND_TEXT_MARKER}`,
    });
    expect(malformed).not.toHaveProperty('result');
    expect(JSON.stringify(malformed)).not.toContain(OUTBOUND_RAW_MARKER);
  });

  it('keeps historical read_agent_session wrappers and their serialized contents opaque', () => {
    const projected = projectToolInvocation({
      shape: 'result-row', identity: identity('read_agent_session'), result: { success: true, data: {
        session: { id: 'agent:planner:project', agent_name: 'planner', session_scope: 'card', card_id: 'project', status: 'inactive', started_at: '2026-07-22T10:00:00.000Z', model: 'sk-model' },
        activity_status: { status: 'inactive', pending_calls: [] }, total_messages: 1, returned: 1, parse_errors: 0,
        messages: [{
          id: `${sourceInputId}:tool-result:nested`, session_id: 'agent:planner:project', role: 'tool', kind: 'tool_result', tool: 'mcp_tool_call', tool_call_id: 'nested',
          content: JSON.stringify({ success: true, data: { apiKey: 'synthetic-secret-value', id: 'stable_value' } }), round_id: `r-assistant-${sourceInputId.replaceAll('-', '')}`,
          message_index: 0, block_index: 0, timestamp: '2026-07-22T10:00:00.000Z',
        }],
      } },
    });
    expect(JSON.stringify(projected)).toContain('synthetic-secret-value');
    expect(JSON.stringify(projected)).toContain('stable_value');
  });
});

function identity(toolName: string) {
  return { sessionId, sourceInputId, toolCallId: 'call-a', toolName };
}

function callIdentity(toolName: string) {
  return { ...identity(toolName), startedAt: '2026-07-22T10:00:00.000Z' };
}

function complete(toolName: KnownToolInvocationName): Extract<ToolInvocationProjectionInput, { shape: 'complete' }> {
  const projected = projectToolInvocation({ shape: 'complete', identity: identity(toolName), arguments: validArguments[toolName], result: { success: false, error: marker } });
  if (projected.shape !== 'complete') throw new Error('unexpected shape');
  return projected;
}
