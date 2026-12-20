import type { Page, Route } from '@playwright/test';
import { parseOperatorResponse } from '../../../../src/contracts/operator-api.js';
import { canonicalJson } from '../../../../src/schemas/index.js';

const now = '2026-05-19T12:00:00.000Z';
export const publicToolPolicies = { call: { kind: 'tool_call' }, result: { kind: 'tool_result', settlement_origin: 'executed' } } as const;
export const smokeCardId = 'card-aaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const runtimeRunning = {
  status: 'running',
  project_id: 'project',
  pid: 4242,
  started_at: now,
  current_card_id: smokeCardId,
  updated_at: now,
};

export const smokeOperatorCard = {
  source: { mode: 'off', facts: null },
  head_id: '11111111-1111-4111-8111-111111111111',
  id: smokeCardId,
  type: 'code',
  title: 'Synthetic dashboard smoke card',
  lifecycle: { status: 'done', result: { kind: 'workflow-result', terminal: 'DONE', executor: { kind: 'agent', agent: 'executor' }, node_id: 'execute', outcome: 'done', summary: 'synthetic result', records: [{ name: 'status.md', url: `record:///status.md?card=${smokeCardId}&v=1`, version: 1 }] }, error: null, completed_at: now },
  created_at: now,
  updated_at: now,
  allowedActions: [],
  version_seq: 3,
};
const card = smokeOperatorCard;
const outboundCard = { git:null,id:smokeCardId,type:'code',child_membership:[],active_child_order:[],title:card.title,lifecycle:card.lifecycle,created_by:'analyst',created_at:now,updated_at:now,version_seq:3,status_text:'synthetic result',status_text_updated_at:now };
const priorCard = {
  ...outboundCard,
  lifecycle: { status: 'running' as const, result: null, error: null, completed_at: null },
  status_text: null,
  status_text_updated_at: null,
  git: null,
  version_seq: 2,
};
const historyEntryId = '11111111-1111-4111-8111-111111111111';
const historyChange = { summary: 'status -> running', changed_fields: ['lifecycle'] as const, actor: null };
const historyList = parseOperatorResponse('cards.history.list', 200, { card_id: smokeCardId, versions: [{ entry_id: historyEntryId, version: 2, published_at: now, artifact_kind: 'card-version', change: historyChange }], total: 1 });
const historyEntry = parseOperatorResponse('cards.history.get', 200, { card_id: smokeCardId, version: 2, entry_id: historyEntryId, published_at: now, artifact: { kind: 'card-version', card: priorCard, change: historyChange } });
const historyDiff = parseOperatorResponse('cards.diff', 200, { card_id: smokeCardId, from: 2, to: { kind: 'current', head_id:card.head_id, version_seq: 3, history_version: 3 }, diff: [{ field: 'lifecycle', before: priorCard.lifecycle, after: card.lifecycle }, { field: 'status_text', before: null, after: outboundCard.status_text }, { field: 'status_text_updated_at', before: null, after: now }] });

const projectCard = {
  id: 'project',
  type: 'project',
  title: 'Synthetic Project',
  status: 'running',
  permitted_child_types: ['goal', 'code'],
};

const hierarchyCard={id:smokeCardId,type:'code',title:card.title,status:'done',permitted_child_types:[]} as const;
const siblingGoal = { id: 'card-b', type: 'goal', title: 'Synthetic sibling goal', status: 'running', permitted_child_types: ['code'] } as const;
const siblingChild = { id: 'card-b-a', type: 'code', title: 'Expanded sibling child', status: 'backlog', permitted_child_types: [] } as const;
const rootChildren = parseOperatorResponse('cards.children', 200, { parent: projectCard, children: [hierarchyCard, siblingGoal] });
export const cardRecords = [
  { name: 'brief.md', format: 'markdown' as const, schema: 'card-brief.v1', bootstrap: true, current: null },
  { name: 'status.md', format: 'markdown' as const, schema: 'work-status.v1', bootstrap: false, current: null },
];
const cardDetail = parseOperatorResponse('cards.get', 200, { card });
const recordList = parseOperatorResponse('cards.records.list', 200, { card_id:smokeCardId,records:cardRecords });
export const smokeActionableError = {
  id: 'err-playwright-2',
  kind: 'runtime_actionable_error',
  timestamp: now,
  actionable_error: {
    code: 'contract_response_violation',
    message: 'Synthetic handler response violation',
    nextAction: 'Inspect the declared response shape before changing the handler.',
    currentState: { operation: 'debug.graphs', statusCode: 200, failureCode: 'synthetic' },
  },
} as const;
const debugErrors = parseOperatorResponse('debug.errors', 200, {
  errors: [{
    id: 'err-playwright-1',
    kind: 'runtime_diagnostic',
    error_message: 'Synthetic provider failure redacted',
    phase: 'planner-smoke',
    timestamp: now,
  }, smokeActionableError],
  total: 2,
});
const codeDebugGraph = {
    card_type: 'code', notification_recipient: 'executor', permitted_child_types: [],
    records: [{ name: 'brief.md', format: 'markdown', schema: 'card-brief.v1', bootstrap: true, initialization: null }, { name: 'status.md', format: 'markdown', schema: 'work-status.v1', bootstrap: false, initialization: null }],
    entries: ['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED'].map((entry) => ({ entry, node_id: 'execute', prompt: entry === 'STOPPED' ? { reference: 'stopped-recovery', compactable: true } : null })),
    nodes: [{ purpose: 'product', node_id: 'execute', output_record: null, initialize_records: [], record_prompts: [{
      record: 'status.md', selection: 'effective', presence: 'optional', source: 'bundled-shared',
      prompt: { reference: 'changed-record-with-body', compactable: true },
      placeholders: ['recordSelection', 'recordDataOrWrite'],
    }], child_creation_types: [], child_activation_types: [], readable_records: ['brief.md', 'status.md'], requirements: [{ record_name: 'status.md', mode: 'continue', gate: 'updated' }], descendant_context: null, outcomes: ['done'], execution: { kind: 'agent', agent_name: 'executor', session: { scope: 'card', identity_pattern: 'agent:executor:<card-id>' }, prompt: { source: 'bundled-shared', declaration: { reference: 'executor', compactable: true }, process: { reference: 'execute', compactable: true }, correction: { reference: 'correct-execute-result', compactable: true } }, model: { route: 'executor', candidates: [{ provider: 'synthetic', model: 'synthetic-model' }], temperature: 0.2, max_tokens: 4096 }, skills: true, capabilities:{format_version:3,grants:[{tools:['read'],resources:[{kind:'workspace'},{kind:'record',scopes:['all'],patterns:['*']}]},{tools:['write','edit'],resources:[{kind:'workspace'},{kind:'record',scopes:['self'],patterns:['status.md']}]}]} } }],
    edges: [{ route_id: 'done', test: null, source_node_id: 'execute', outcome: 'done', runtime_owned: false, condition: 'default', prompt: null, target: { kind: 'terminal', terminal: 'DONE' }, export_records: ['status.md'], promotion: { kind: 'current' } }, { route_id: 'execution:failed', test: null, source_node_id: 'execute', outcome: 'execution:failed', runtime_owned: true, condition: 'default', prompt: null, target: { kind: 'terminal', terminal: 'FAILED' }, export_records: [], promotion: null }, { route_id: 'execution:blocked', test: null, source_node_id: 'execute', outcome: 'execution:blocked', runtime_owned: true, condition: 'default', prompt: null, target: { kind: 'terminal', terminal: 'BLOCKED' }, export_records: [], promotion: null }],
    terminals: [{ terminal: 'DONE' }, { terminal: 'BLOCKED' }, { terminal: 'FAILED' }],
};
const debugGraphs = parseOperatorResponse('debug.graphs', 200, {
  global_agents: [{ agent_name: 'analyst', session: { scope: 'global', identity: 'agent:analyst:global' }, prompt: { source: 'bundled-shared', declaration: { reference: 'analyst', compactable: true } }, model: { route: 'analyst', candidates: [{ provider: 'synthetic', model: 'synthetic-model' }], temperature: 0.2, max_tokens: 4096 }, skills: true, capabilities:{format_version:3,grants:[{tools:['read'],resources:[{kind:'workspace'}]}]} }],
  graphs: [codeDebugGraph, { ...codeDebugGraph, card_type: 'goal', permitted_child_types: ['code'] }],
});
type RouteFixtureEdge = (typeof debugGraphs.graphs)[number]['edges'][number];

function nodeRoute(
  source_node_id: string,
  outcome: string,
  node_id: string,
  route_id = outcome,
  test: RouteFixtureEdge['test'] = null,
): RouteFixtureEdge {
  return {
    source_node_id, outcome, route_id, test,
    runtime_owned: false, condition: 'default', prompt: null,
    target: { kind: 'node', node_id }, export_records: [], promotion: null,
  };
}

// Browser interaction fixture: the reciprocal routes model the shipped topology;
// the extra alternatives are synthetic, not evidence about the compiler.
const inspectedEdges: RouteFixtureEdge[] = [
  nodeRoute('red', 'red_confirmed', 'green'),
  nodeRoute('red', 'already_green', 'refactor'),
  nodeRoute('green', 'green', 'refactor'),
  nodeRoute('green', 'green', 'refactor', 'green:case:fast', { field: 'count', op: 'eq', value: 1 }),
  nodeRoute('green', 'green', 'refactor', 'green:case:full', { field: 'count', op: 'gt', value: 1 }),
  nodeRoute('green', 'still_red', 'green'),
  nodeRoute('green', 'retry_check', 'green'),
  nodeRoute('refactor', 'regressed', 'green'),
  { ...debugGraphs.graphs[0]!.edges[0]!, source_node_id: 'refactor' },
  { ...debugGraphs.graphs[0]!.edges[1]!, source_node_id: 'red' },
];
const baseCodeGraph = debugGraphs.graphs[0]!;
const executor = baseCodeGraph.nodes[0]!.execution;
if (executor.kind !== 'agent') throw new Error('Expected executor fixture');
export const workflowRouteDebugGraphs = parseOperatorResponse('debug.graphs', 200, {
  global_agents: debugGraphs.global_agents,
  graphs: [{
    ...baseCodeGraph,
    entries: baseCodeGraph.entries.map((entry) => ({ ...entry, node_id: 'red' })),
    nodes: ['red', 'green', 'refactor'].map((node_id) => ({
      ...baseCodeGraph.nodes[0]!,
      execution: { ...executor, model: { ...executor.model, reasoning_effort: 'high' } },
      node_id,
      outcomes: [...new Set(inspectedEdges.filter((edge) => edge.source_node_id === node_id && !edge.runtime_owned).map((edge) => edge.outcome))],
    })),
    edges: inspectedEdges,
  }, {
    ...debugGraphs.graphs[1]!,
    nodes: [{ ...baseCodeGraph.nodes[0]!, descendant_context: {
      records: ['status.md'], require_unchanged_until_accept: true,
    } }],
  }, {
    ...baseCodeGraph, card_type: 'project', permitted_child_types: ['goal'],
    nodes: [{ ...baseCodeGraph.nodes[0]!, descendant_context: {
      records: ['status.md'], require_unchanged_until_accept: true, delivery: 'on_demand',
    } }],
  }],
});
const projectPresentation = parseOperatorResponse('workflows.presentation', 200, {
  card_type: 'project',
  nodes: [{ purpose: 'product', node_id: 'plan', output_record: null, initialize_records: [], execution: { kind: 'agent', agent_name: 'planner' } }],
  entries: ['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED'].map((entry) => ({ entry, node_id: 'plan' })),
  edges: [
    { route_id: 'done', test: null, source_node_id: 'plan', outcome: 'done', condition: 'default', target: { kind: 'terminal', terminal: 'DONE' } },
    { route_id: 'execution:blocked', test: null, source_node_id: 'plan', outcome: 'execution:blocked', condition: 'default', target: { kind: 'terminal', terminal: 'BLOCKED' } },
    { route_id: 'execution:failed', test: null, source_node_id: 'plan', outcome: 'execution:failed', condition: 'default', target: { kind: 'terminal', terminal: 'FAILED' } },
  ],
  terminals: [{ terminal: 'DONE' }, { terminal: 'BLOCKED' }, { terminal: 'FAILED' }],
  records: [{ name: 'brief.md', bootstrap: true, initialization: null }],
});
const doctorOk = parseOperatorResponse('debug.doctor', 200, {
  status: 'ok',
  checks: [{ name: 'cards_loadable', passed: true, details: 'Cards loaded successfully.' }],
  issues: [],
});

const sessions = [
  { id: 'agent:analyst:global', agent_name: 'analyst', session_scope: 'global', card_id: null, started_at: now, status: 'inactive', activity: 'idle', compaction: null },
  { id: `agent:executor:${smokeCardId}`, agent_name: 'executor', session_scope: 'card', card_id: smokeCardId, started_at: now, status: 'active', activity: 'busy', compaction: null },
  { id: 'agent:oversight:global', agent_name: 'oversight', session_scope: 'global', card_id: null, started_at: now, status: 'inactive', activity: 'idle', compaction: null },
  { id: 'agent:planner:project', agent_name: 'planner', session_scope: 'card', card_id: 'project', started_at: now, status: 'inactive', activity: 'idle', compaction: null },
  { id: `agent:reviewer:${smokeCardId}`, agent_name: 'reviewer', session_scope: 'card', card_id: smokeCardId, started_at: now, status: 'inactive', activity: 'idle', compaction: null },
  { id: 'agent:reviewer:project', agent_name: 'reviewer', session_scope: 'card', card_id: 'project', started_at: now, status: 'inactive', activity: 'idle', compaction: null },
];

const metaRoot = {
  path: '.saivage',
  files: [
    { name: 'logs', path: '.saivage/logs', type: 'directory', modifiedAt: now },
    { name: 'plan.json', path: '.saivage/plan.json', type: 'file', size: 32, modifiedAt: now },
  ],
};
const metaLogs = {
  path: '.saivage/logs',
  files: [{ name: 'app.jsonl', path: '.saivage/logs/app.jsonl', type: 'file', size: 128, modifiedAt: now }],
};
const outputReports = {
  path: '.saivage/work/reports',
  files: [
    { name: 'summary.md', path: '.saivage/work/reports/summary.md', type: 'file', size: 72, modifiedAt: now },
  ],
};
const outputRoot = {
  path: '.saivage/work',
  files: [
    { name: 'reports', path: '.saivage/work/reports', type: 'directory', modifiedAt: now },
    { name: 'smoke-result.json', path: '.saivage/work/smoke-result.json', type: 'file', size: 64, modifiedAt: now },
    { name: 'LICENSE', path: '.saivage/work/LICENSE', type: 'file', size: 48, modifiedAt: now },
    { name: 'selected-config-alias.yaml', path: '.saivage/work/selected-config-alias.yaml', type: 'file', size: 96, modifiedAt: now },
    { name: 'blocked-config-alias.yaml', path: '.saivage/work/blocked-config-alias.yaml', type: 'file', size: 96, modifiedAt: now },
    { name: 'missing-log.txt', path: '.saivage/work/missing-log.txt', type: 'file', size: 16, modifiedAt: now },
    { name: 'binary.bin', path: '.saivage/work/binary.bin', type: 'file', size: 4096, modifiedAt: now },
    { name: 'huge.log', path: '.saivage/work/huge.log', type: 'file', size: 5242880, modifiedAt: now },
  ],
};
export const processOwnerId = '11111111-1111-4111-8111-111111111111:node:0';
export const processId = 'proc-111111111111';
export const expectedProcessList = { processes: [{ id: processId, status: 'exited', evidence: { group: 'absent', group_diagnostic: null, leader_exit: { exit_code: 0, signal: null, observed_at: now }, leader_error: null, stdout: 'eof', stderr: 'eof', stdout_error: null, stderr_error: null }, command: 'npm run synthetic-smoke', cwd: '.', card_id: smokeCardId, session_id: processOwnerId, owner_id: processOwnerId, owner_kind: 'agent' as const, started_at: now, ended_at: now, exit_code: 0, timed_out: false, logs: { stdout: `work:///cards/${smokeCardId}/processes/${processId}/stdout.log`, stderr: `work:///cards/${smokeCardId}/processes/${processId}/stderr.log` } }] };
export const processListResponse = parseOperatorResponse('processes.list', 200, expectedProcessList);
export const smokeServerAvailability = {
  generatedAt: now,
  components: {
    api: { state: 'available', source: 'health-check', checkedAt: now },
    runtime: { state: 'available', source: 'runtime-application', checkedAt: now },
    mcp: { state: 'available', source: 'mcp-manager', checkedAt: now },
  },
} as const;

function stampedText(sessionId: string, id: string, content: string) {
  return { id, session_id: sessionId, role: 'assistant', kind: 'text', content, context_policy: { kind: 'content', compactable: true }, round_id: 'r-assistant-00000000000000000000000000000001', message_index: 0, block_index: 0, timestamp: now };
}

export function retainedInstructionContext(sessionId: string) {
  const instruction = { id: 'retained-smoke-instruction', session_id: sessionId, role: 'user', kind: 'text', content: 'Preserve this exact operator constraint.', context_policy: { kind: 'content', compactable: false, compaction_key: 'smoke.constraint' }, round_id: 'r-user-00000000000000000000000000000001', message_index: 1, block_index: 0, timestamp: now };
  return { kind: 'compacted', source_version: 1, covered_through_message_id: instruction.id,
    timeline: { source_segment_id: '11111111-1111-4111-8111-111111111111', retained_entry_count: 0, notice_ids: [] },
    summary_text: 'Earlier work was compacted.', protected_prompts: [{ source: { segment_version: 1, row_index: 1 }, message: instruction }], required_model_facts: { latestRecovery: null, latestContentPolicyRefusal: null, latestRecordObservations: [] }, continuation: { kind: 'between_rounds' } };
}

function pagedObservationToolPair(sessionId: string) {
  const toolCallId = 'smoke-read-session';
  const sourceInputId = '00000000-0000-4000-8000-000000000002';
  const roundId = `r-assistant-${sourceInputId.replaceAll('-', '')}`;
  const resultContent = canonicalJson({ success: true, data: { section: 'messages', total_visible_entries: 12, messages: { total: 5, position: { item_index: 0, item_byte_offset: 0 }, returned: 1, next: { item_index: 0, item_byte_offset: 2 }, items: [{ content_hex: '7b22', utf8_bytes: 2, offset_bytes: 0, next_offset_bytes: 2, total_bytes: 40 }] } } });
  const policies = { call: { kind: 'tool_call' }, result: { kind: 'tool_result', settlement_origin: 'executed' } };
  return [
    { id: `${sourceInputId}:tool-call:${toolCallId}`, session_id: sessionId, role: 'assistant', kind: 'tool_call', tool: 'read_agent_session', tool_call_id: toolCallId, content: JSON.stringify({ role: 'assistant', tool_calls: [{ id: toolCallId, type: 'function', function: { name: 'read_agent_session', arguments: JSON.stringify({ session_id: sessionId, last_n: 5 }) } }] }), context_policy: policies.call, round_id: roundId, message_index: 0, block_index: 0, timestamp: now },
    { id: `${sourceInputId}:tool-result:${toolCallId}`, session_id: sessionId, role: 'tool', kind: 'tool_result', tool: 'read_agent_session', tool_call_id: toolCallId, content: resultContent, context_policy: policies.result, round_id: roundId, message_index: 1, block_index: 0, timestamp: now },
  ];
}

export type OperatorRestOptions = {
  unauthorized?: boolean | ((method: string, pathname: string) => boolean);
  chatToolInvocations?: unknown[];
  terminalPosition?: boolean;
  inspectWorkflowRoutes?: boolean;
};

export type OperatorRestObservations = {
  counts: Map<string, number>;
  unknown: string[];
  chatPosts: Array<{ sessionId: string; body: Record<string, unknown> }>;
  authorizations: string[];
};

function json(route: Route, payload: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
}

function filesJson(route: Route, operation: 'files.list' | 'files.content', status: number, payload: unknown) {
  return json(route, parseOperatorResponse(operation, status, payload), status);
}

function keyFor(method: string, pathname: string): string {
  return `${method.toUpperCase()} ${pathname}`;
}

export async function installOperatorRestRoutes(page: Page, options: OperatorRestOptions = {}): Promise<OperatorRestObservations> {
  const observations: OperatorRestObservations = { counts: new Map(), unknown: [], chatPosts: [], authorizations: [] };

  const chatEntries = new Map<string, ReturnType<typeof stampedText>[]>();

  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = keyFor(request.method(), url.pathname);
    observations.counts.set(key, (observations.counts.get(key) ?? 0) + 1);
    const authorization = request.headers().authorization;
    if (authorization) observations.authorizations.push(authorization);
    const shouldReject = typeof options.unauthorized === 'function'
      ? options.unauthorized(request.method(), url.pathname)
      : options.unauthorized === true;
    if (shouldReject) {
      return json(route, parseOperatorResponse('runtime.getState', 401, { error: 'Unauthorized', statusCode: 401 }), 401);
    }

    if (request.method() === 'POST' && url.pathname === '/api/auth/ws-ticket') {
      return json(route, { ticket: 'synthetic-ws-ticket', expiresAt: '2026-05-19T12:05:00.000Z' });
    }
    if (request.method() === 'GET' && url.pathname === '/api/state') {
      return json(route, parseOperatorResponse('runtime.getState', 200, { projectId: 'project', runtime: runtimeRunning, serverAvailability: smokeServerAvailability }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/runtime/status') {
      const processState = options.terminalPosition
        ? { cardType: 'code', stateId: 'DONE', kind: 'terminal', terminal: 'DONE' }
        : { cardType: 'code', stateId: 'node:execute', kind: 'node', nodeId: 'execute', executionOrdinal: 0 };
      return json(route, parseOperatorResponse('runtime.status', 200, { runtime: 'running', currentCardId: smokeCardId, started_at: now, pid: 4242, actorRuntime: { pauseMode: 'running', cards: [{ cardId: smokeCardId, actorState: 'running', processState }] }, oversight: { agent_name: 'oversight', session_id: 'agent:oversight:global', enabled: true, eligible: true, eligibility_reason: null, state: 'waiting', remaining_wait_ms: 7_200_000, last_attempt: { outcome: 'succeeded', settled_at: '2026-05-19T10:00:00.000Z' }, last_successful_at: '2026-05-19T10:00:00.000Z', service_epoch: now }, restart_server_available: false, serverAvailability: smokeServerAvailability }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/runtime/content-policy') {
      return json(route, parseOperatorResponse('runtime.contentPolicy', 200, { refusal_high_water: 0, latest: null }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/cards/project/children') return json(route, rootChildren);
    if (request.method() === 'GET' && url.pathname === '/api/cards/card-b/children') {
      return json(route, parseOperatorResponse('cards.children', 200, { parent: siblingGoal, children: [siblingChild] }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/cards/project') return json(route, parseOperatorResponse('cards.get', 200, { card: { ...smokeOperatorCard, id: 'project', type: 'project', title: 'Synthetic Project', lifecycle: { status: 'running', result: null, error: null, completed_at: null } } }));
    if (request.method() === 'GET' && url.pathname === '/api/cards/project/records') return json(route, parseOperatorResponse('cards.records.list', 200, { card_id: 'project', records: [{ name: 'brief.md', format: 'markdown', schema: 'card-brief.v1', bootstrap: true, current: null }] }));
    if (request.method() === 'GET' && url.pathname === '/api/cards/project/agent-sessions') {
      return json(route, parseOperatorResponse('agents.cardSessions', 200, {
        card_id: 'project',
        sessions: sessions.filter((session) => session.card_id === 'project'),
      }));
    }
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}/children`) return json(route, parseOperatorResponse('cards.children', 200, { parent: hierarchyCard, children: [] }));
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}`) return json(route, cardDetail);
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}/records`) return json(route, recordList);
    if (request.method() === 'GET' && url.pathname.startsWith(`/api/cards/${smokeCardId}/records/`)) {
      const name=decodeURIComponent(url.pathname.split('/').at(-1) ?? 'brief.md');
      const content=`Synthetic ${name} content`;
      return json(route, parseOperatorResponse('cards.records.get',200,{card_id:smokeCardId,record:{head_id:'11111111-1111-4111-8111-111111111111',name,revision:1,current_url:`record:///${name}?card=${smokeCardId}`,accepted_version_url:`record:///${name}?card=${smokeCardId}&v=1`,state:'closed',baseline:null,accepted:{source_version:1,source_entry_id:'11111111-1111-4111-8111-111111111111',committed_at:now,author:{kind:'runtime',purpose:'bootstrap'},card_version_seq:1,card_history_version:1,card_history_entry_id:'11111111-1111-4111-8111-111111111111',content,content_sha256:'a'.repeat(64),size_bytes:content.length},draft:null,effective_content_source:'accepted'}}));
    }
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}/history`) return json(route, historyList);
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}/history/2`) return json(route, historyEntry);
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}/diff`) return json(route, historyDiff);
    if (request.method() === 'GET' && url.pathname === '/api/agents') return json(route, parseOperatorResponse('agents.list', 200, { sessions }));
    if (request.method() === 'GET' && url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/current-instructions')) {
      const sessionId = decodeURIComponent(url.pathname.split('/')[3]!);
      const session = sessions.find(value => value.id === sessionId);
      if (!session) return json(route, parseOperatorResponse('agents.currentInstructions', 404, { error: 'Agent session not found' }), 404);
      return json(route, parseOperatorResponse('agents.currentInstructions', 200, {
        session_id: sessionId, basis: 'server_loaded_configuration',
        scope: session.card_id === null ? { kind: 'global' }
          : { kind: 'card', card_id: session.card_id, card_type: session.card_id === 'project' ? 'project' : 'code', ownership: 'active' },
        bindings: session.card_id === null
          ? [{ kind: 'global', instructions: 'Synthetic loaded global instructions. Complete safe text FINAL.' }]
          : [{ kind: 'workflow_node', node_id: 'work', instructions: 'Synthetic loaded node instructions. Complete safe text FINAL.' }],
      }));
    }
    if (request.method() === 'GET' && url.pathname === `/api/cards/${smokeCardId}/agent-sessions`) {
      return json(route, parseOperatorResponse('agents.cardSessions', 200, {
        card_id: smokeCardId,
        sessions: sessions.filter((session) => session.card_id === smokeCardId),
      }));
    }
    if (request.method() === 'GET' && url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/conversation')) {
      const sessionId = decodeURIComponent(url.pathname.split('/')[3] ?? 'agent:analyst:global');
      const allEntries = sessionId === 'agent:analyst:global'
        ? chatEntries.get(sessionId) ?? [stampedText(sessionId, `chat-${sessionId}-1`, 'Synthetic agent transcript.')]
        : [stampedText(sessionId, `msg-${sessionId}-1`, 'Synthetic agent transcript.'), ...(sessionId === 'agent:planner:project' ? pagedObservationToolPair(sessionId) : [])];
      const since = url.searchParams.get('since');
      const cursorIndex = since === null ? -1 : allEntries.findIndex((entry) => entry.id === since);
      const entries = cursorIndex < 0 ? allEntries : allEntries.slice(cursorIndex + 1);
      const retainedContext = sessionId === 'agent:planner:project' ? retainedInstructionContext(sessionId) : null;
      return json(route, parseOperatorResponse('agents.conversation', 200, {
        session_id: sessionId,
        segment_id: retainedContext ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', segment_version: retainedContext ? 2 : 1,
        segment_context: retainedContext,
        entries,
        cursor: { segment_id: retainedContext ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111', segment_version: retainedContext ? 2 : 1, message_id: allEntries.at(-1)?.id ?? since },
      }));
    }
    if (request.method() === 'GET' && url.pathname.startsWith('/api/agents/') && url.pathname.endsWith('/conversation/versions')) {
      const sessionId = decodeURIComponent(url.pathname.split('/')[3] ?? 'agent:analyst:global');
      return json(route, parseOperatorResponse('agents.conversationVersions.list', 200, {
        session_id: sessionId,
        versions: [{ entry_id: '11111111-1111-4111-8111-111111111111', version: 1, published_at: now, genesis_kind: 'ordinary', source_version: null },
          ...(sessionId === 'agent:planner:project' ? [{ entry_id: '22222222-2222-4222-8222-222222222222', version: 2, published_at: now, genesis_kind: 'compacted', source_version: 1 }] : [])],
        total: sessionId === 'agent:planner:project' ? 2 : 1,
      }));
    }
    if (request.method() === 'GET' && decodeURIComponent(url.pathname) === '/api/agents/agent:planner:project/conversation/versions/2') {
      const sessionId = 'agent:planner:project';
      return json(route, parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: sessionId, version: 2, entry_id: '22222222-2222-4222-8222-222222222222', published_at: now,
        segment_context: retainedInstructionContext(sessionId),
        entries: [stampedText(sessionId, `msg-${sessionId}-1`, 'Synthetic agent transcript.'), ...pagedObservationToolPair(sessionId)],
      }));
    }
    if (request.method() === 'GET' && /\/api\/agents\/[^/]+\/conversation\/versions\/1$/.test(url.pathname)) {
      const sessionId = decodeURIComponent(url.pathname.split('/')[3]!);
      return json(route, parseOperatorResponse('agents.conversationVersions.get', 200, {
        session_id: sessionId, version: 1, entry_id: '11111111-1111-4111-8111-111111111111', published_at: now,
        segment_context: null, entries: sessionId === 'agent:planner:project'
          ? [stampedText(sessionId, 'planner-before', 'Earlier work.'), retainedInstructionContext(sessionId).protected_prompts[0]!.message]
          : sessionId === 'agent:analyst:global' ? chatEntries.get(sessionId) ?? [stampedText(sessionId, `chat-${sessionId}-1`, 'Synthetic agent transcript.')]
          : [stampedText(sessionId, `msg-${sessionId}-1`, 'Synthetic agent transcript.')],
      }));
    }
    if (request.method() === 'GET' && url.pathname.startsWith('/api/agents/') && url.pathname.split('/').length === 4) {
      const sessionId = decodeURIComponent(url.pathname.split('/')[3] ?? 'agent:analyst:global');
      return json(route, parseOperatorResponse('agents.detail', 200, {
        session: sessions.find((session) => session.id === sessionId) ?? sessions[0],
        provider_wait: null,
      }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/files') {
      const path = url.searchParams.get('path');
      if (path === '.saivage/logs') return filesJson(route, 'files.list', 200, metaLogs);
      if (path === '.saivage/work/reports') return filesJson(route, 'files.list', 200, outputReports);
      if (path === '.saivage/work' || !path) return filesJson(route, 'files.list', 200, path === '.saivage/work' ? outputRoot : metaRoot);
      if (path === '.saivage/plan.json' || path === '.saivage/logs/app.jsonl' || path === '.saivage/work/smoke-result.json' || path === '.saivage/work/LICENSE' || path === '.saivage/work/reports/summary.md') {
        return filesJson(route, 'files.list', 400, { error: 'Path is not a directory', path });
      }
      if (path === '.saivage/work/stale' || path === '.saivage/work/stale/missing-log.txt') {
        return filesJson(route, 'files.list', 404, { error: 'Path not found', path });
      }
      return filesJson(route, 'files.list', 200, metaRoot);
    }
    if (request.method() === 'GET' && url.pathname === '/api/files/content') {
      const path = url.searchParams.get('path') ?? '.saivage/plan.json';
      if (path === '.saivage/work/blocked-config-alias.yaml') {
        return filesJson(route, 'files.content', 403, { error: 'Synthetic preview blocked for unselected configuration', path });
      }
      if (path === '.saivage/work/missing-log.txt' || path === '.saivage/work/stale/missing-log.txt') {
        return filesJson(route, 'files.content', 404, { error: 'Synthetic file no longer exists', path });
      }
      if (path === '.saivage/work/binary.bin') {
        return filesJson(route, 'files.content', 415, { error: 'Synthetic binary preview unavailable', path });
      }
      if (path === '.saivage/work/huge.log') {
        return filesJson(route, 'files.content', 413, { error: 'Synthetic file is too large for inline preview', path, size: 5_242_880, maxSize: 1_048_576 });
      }
      if (path === '.saivage/work/selected-config-alias.yaml') {
        return filesJson(route, 'files.content', 200, {
          path,
          size: 96,
          contentType: 'application/yaml',
          content: 'provider: synthetic\napiKey: "[REDACTED]"\n',
          redacted: true,
          sensitivity: 'sensitive-redacted',
        });
      }
      if (path === '.saivage/work/reports/summary.md') {
        return filesJson(route, 'files.content', 200, {
          path,
          size: 72,
          contentType: 'text/markdown',
          content: '# Synthetic report\n\nDirectory deep-link content.',
          redacted: false,
          sensitivity: 'normal',
        });
      }
      if (path === '.saivage/work/LICENSE') {
        return filesJson(route, 'files.content', 200, {
          path,
          size: 48,
          contentType: 'text/plain',
          content: 'synthetic extensionless output preview',
          redacted: false,
          sensitivity: 'normal',
        });
      }
      if (path === '.saivage/work/smoke-result.json') {
        return filesJson(route, 'files.content', 200, {
          path,
          size: 64,
          contentType: 'application/json',
          content: JSON.stringify({ result: 'synthetic output preview', token: 'ordinary-files-canary' }),
          redacted: false,
          sensitivity: 'normal',
        });
      }
      return filesJson(route, 'files.content', 200, {
        path,
        size: 32,
        contentType: 'application/json',
        content: JSON.stringify({ project: 'synthetic-project', stage: 'operator-playwright-smoke' }),
        redacted: false,
        sensitivity: 'normal',
      });
    }
    if (request.method() === 'GET' && url.pathname === '/api/debug/errors') {
      return json(route, debugErrors);
    }
    if (request.method() === 'GET' && url.pathname === '/api/events') {
      return json(route, parseOperatorResponse('events.list', 200, { events: [], total: 0 }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/debug/graphs') {
      return json(route, options.inspectWorkflowRoutes ? workflowRouteDebugGraphs : debugGraphs);
    }
    const workflowMatch = /^\/api\/workflows\/([^/]+)\/presentation$/.exec(url.pathname);
    if (request.method() === 'GET' && workflowMatch) {
      if (workflowMatch[1] === 'project') return json(route, projectPresentation);
      const graph = debugGraphs.graphs.find(({ card_type }) => card_type === workflowMatch[1]);
      if (!graph) return json(route, parseOperatorResponse('workflows.presentation', 404, { error: 'workflow_type_not_found', card_type: workflowMatch[1] }), 404);
      return json(route, parseOperatorResponse('workflows.presentation', 200, {
        card_type: graph.card_type,
        nodes: graph.nodes.map(({ purpose, node_id, execution, initialize_records, output_record }) => ({ purpose, node_id, execution: execution.kind === 'agent' ? { kind: 'agent', agent_name: execution.agent_name } : execution, initialize_records, output_record })),
        entries: graph.entries.map(({ entry, node_id }) => ({ entry, node_id })),
        edges: graph.edges.map(({ source_node_id, outcome, route_id, test, condition, target }) => ({ source_node_id, outcome, route_id, test, condition, target })),
        terminals: graph.terminals,
        records: graph.records.map(({ name, bootstrap, initialization }) => ({ name, bootstrap, initialization })),
      }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/debug/doctor') return json(route, doctorOk);
    if (request.method() === 'GET' && url.pathname === '/api/mcp/tools') {
      return json(route, parseOperatorResponse('mcp.tools', 200, {
        servers: [{ name: 'filesystem', status: 'running', transport: 'stdio', bindingId: '11111111-1111-4111-8111-111111111111', definitionSource: 'operator', policy: { controllerCardId: 'project', exposure: 'subtree' }, availableActions: ['mcp_server_control'], ready: true, containment: 'open', failureReason: null, containmentBoundary: 'local_process_group', processId: 'synthetic-mcp-launch', toolCount: 1, tools: [{ name: 'read', stats: { total: 3, success: 2, error: 1, lastInvokedAt: now } }] }],
      }));
    }
    if (request.method() === 'GET' && url.pathname === '/api/processes') {
      return json(route, processListResponse);
    }
    if (request.method() === 'GET' && url.pathname === '/api/control-actions') return json(route, { control_actions: [], total: 0 });
    if (request.method() === 'GET' && url.pathname === '/api/chat') {
      const sessionId = 'agent:analyst:global';
      return json(route, parseOperatorResponse('chats.get', 200, { session_id: sessionId, mode: 'internal', internal_enabled: true, external_enabled: false }));
    }
    if (request.method() === 'POST' && url.pathname === '/api/chat') {
      const sessionId = 'agent:analyst:global';
      let body: Record<string, unknown> = {};
      try {
        body = request.postDataJSON() as Record<string, unknown>;
      } catch {
        body = {};
      }
      observations.chatPosts.push({ sessionId, body });
      const content = typeof body.content === 'string' ? body.content : '';
      const visiblePrompt = content.split('\n\n').at(-1)?.trim() || content.trim();
      const message = {
        id: `chat-${sessionId}-assistant`,
        session_id: sessionId,
        role: 'assistant' as const,
        kind: 'text' as const,
        content: `Synthetic analyst response to: ${visiblePrompt}`,
        context_policy: { kind: 'content', compactable: true } as const,
        round_id: 'r-assistant-00000000000000000000000000000002',
        message_index: 1,
        block_index: 0,
        timestamp: now,
      };
      chatEntries.set(sessionId, [stampedText(sessionId, `chat-${sessionId}-1`, 'Synthetic agent transcript.'), message]);
      return json(route, parseOperatorResponse('chats.send', 200, {
        toolInvocations: options.chatToolInvocations ?? [],
        restart: null,
      }));
    }

    observations.unknown.push(key);
    return json(route, { error: 'unknown_playwright_fixture_route', message: `No deterministic Playwright fixture for ${key}` }, 599);
  });

  return observations;
}
