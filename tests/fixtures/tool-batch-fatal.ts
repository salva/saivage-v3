import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname } from 'node:path';
import { z } from 'zod';

const mode = process.argv[2]!;
const marker = process.argv[3]!;
const projectRoot = dirname(marker);
const trace = fs.openSync(marker, 'a');
const mark = (event: string) => write(trace, `${event} `);
let armed = false;
let uncertain = false;
const write = fs.writeSync as (...args: unknown[]) => number;
fs.writeSync = ((...args: unknown[]) => {
  const bytes = args[1];
  if (!armed || args[0] === 2 || !ArrayBuffer.isView(bytes)) return write(...args);
  const line = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString();
  if (uncertain) mark('late-write');
  const event = line.includes('"attempt_index":') ? 'evidence'
    : line.includes(':tool-call:first"') ? 'declaration'
    : mode === 'batch-recovery' && ['first', 'middle', 'final'].every(id => line.includes(`:tool-result:${id}"`)) ? 'recovery'
    : ['first', 'middle', 'final'].find(id => line.includes(`:tool-result:${id}"`));
  if (event) mark(event);
  const count = write(...args);
  if (event && mode === `batch-${event}`) {
    uncertain = true;
    throw new Error(mode);
  }
  return count;
}) as typeof fs.writeSync;
const close = fs.closeSync;
fs.closeSync = fd => { if (uncertain) mark('late-close'); close(fd); };
const open = fs.openSync;
fs.openSync = (...args) => { if (uncertain) mark('late-open'); return open(...args); };
syncBuiltinESMExports();

const { initProjectTree, CardService } = await import('../helpers/canonical-project.js');
const { createApplicationFatalPort } = await import('../../src/contracts/publication-outcome.js');
const { AnalystSession } = await import('../../src/runtime/actors/analyst-session.js');
const { testCompactionPolicy, unusedSummarizerProvider } = await import('../helpers/llm-test-helpers.js');
const { defineTool, executedToolOutcome, OPERATIONAL_RESULT_POLICY_TEMPLATE } = await import('../../src/tools/invocation.js');
const { toolSucceeded } = await import('../../src/contracts/tool-result.js');
const { InvocationService } = await import('../../src/agents/invocation-service.js');
const { MemoryCandidateAvailability } = await import('../../src/agents/candidate-availability.js');
const { invocationProviderRegistry } = await import('../helpers/invocation-provider-fixture.js');
const { NO_FRESHNESS_EFFECTS } = await import('../../src/contracts/index.js');
const { createInvocationServiceProvider } = await import('../../src/application/invocation-service-provider.js');
initProjectTree(projectRoot);
const sessionId = 'agent:analyst:global';
const { appendStartupEvidence } = await import('../helpers/startup-session-fixtures.js');
appendStartupEvidence(projectRoot, sessionId);
const candidate = { provider: 'test', account: null, model: 'test-model' };
const tool = defineTool({
  name: 'probe', description: 'Fixture', inputSchema: z.object({}),
  resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
  executor: async () => { mark('enter'); return executedToolOutcome('none', toolSucceeded(null)); },
});
const calls = ['first', 'middle', 'final'].map(id => ({
  id, type: 'function', function: { name: tool.name, arguments: '{}' },
}));
globalThis.fetch = async () => {
  mark('send');
  return Response.json({ choices: [{ message: { content: null, tool_calls: calls }, finish_reason: 'tool_calls' }] });
};
if (mode === 'batch-recovery') {
  const { appendConversationBatch } = await import('../../src/persistence/conversation-file.js');
  const { buildGlobalAgentIngressRows } = await import('../../src/runtime/actors/conversation-session.js');
  appendConversationBatch({ projectRoot }, buildGlobalAgentIngressRows(sessionId,
    '00000000-0000-4000-8000-000000000001', 'fixture', { kind: 'unavailable', reason: 'not_recorded' }));
  const { toolCallRowPolicy } = await import('../helpers/row-policy-fixtures.js');
  const policy = toolCallRowPolicy();
  if (policy.kind !== 'tool_call') throw new Error('Expected call policy');
  appendConversationBatch({ projectRoot }, calls.map((call, block_index) => ({
    id: `00000000-0000-4000-8000-000000000001:tool-call:${call.id}`,
    session_id: sessionId, role: 'assistant', kind: 'tool_call', tool: tool.name, tool_call_id: call.id,
    context_policy: { ...policy, batch_size: calls.length },
    content: JSON.stringify({ role: 'assistant', tool_calls: [call] }),
    timestamp: new Date().toISOString(), round_id: 'r-assistant-00000000000040008000000000000001',
    block_index, message_index: 1,
  })));
}
const session = new AnalystSession({
  sessionId, agentName: 'analyst', cardTypeVocabulary: ['project', 'code'],
  fatalPort: createApplicationFatalPort(), modelParams: { temperature: 0, maxTokens: 1000 },
  capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true },
  candidateChain: [candidate], routeUsableInputTokens: 80_000,
  promptTemplates: { render: () => ({ text: 'fixture' }) }, restartCapability: { available: false },
  provider: createInvocationServiceProvider(new InvocationService({
    projectRoot, registry: invocationProviderRegistry([candidate]),
    candidateAvailability: new MemoryCandidateAvailability(), freshness: NO_FRESHNESS_EFFECTS,
  }), projectRoot),
  conversations: { projectRoot }, compactionPolicy: testCompactionPolicy,
  compactor: { shouldCompact: () => false, compact: async () => { throw new Error('Unexpected compaction'); } },
  summarizerProvider: unusedSummarizerProvider, cardStore: new CardService(projectRoot),
  runtimeCurrent: () => ({ status: 'stopped', currentCardId: null }),
  runtimeProjectionChanged() { if (uncertain) mark('late-update'); },
  createInvocationSurface: () => ({
    agentName: 'analyst', tools: new Map([[tool.name, tool]]), providers: [{ providerName: 'fixture', tools: [tool] }],
  }),
  shutdownProcesses: async () => { mark('cleanup'); },
});
armed = true;
await session.submit({ userContent: 'fixture' }).finally(() => mark('returned'));
