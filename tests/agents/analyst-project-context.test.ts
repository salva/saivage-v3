import { searchOffers } from '../helpers/workspace-offers.js';
import type { ProviderTurnCompletion } from '../../src/contracts/index.js';
import { imageEstimatedTokens, usableInputTokens } from '../../src/contracts/index.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createObservedCollections } from '../../src/retrieval/index.js';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AnalystSession } from '../../src/runtime/actors/analyst-session.js';
import { ManagedProcessGroupRegistry } from '../../src/runtime/managed-process-group-registry.js';
import type { CardService as CardServiceType } from '../../src/cards/store-api.js';
import { surfaceToolDefinitions, type InvocationSurface } from '../../src/tools/invocation.js';
import { surfaceToolContracts } from '../../src/tools/runtime-tool-catalog.js';
import { CardService, initProjectTree } from '../helpers/canonical-project.js';
import { formatVocabularySnippet } from '../../src/tools/prompt-api.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { sha256Hex } from '../../src/schemas/index.js';
import {
  scriptedAdmissionProvider,
  testCompactionPolicy,
  testCompactor,
  unusedSummarizerProvider,
} from '../helpers/llm-test-helpers.js';
import { ANALYST_ORIENTATION_MAX_BYTES } from '../../src/application/read-models/analyst-orientation.js';
import { readConversation } from '../../src/persistence/conversation-file.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { templateConfig } from '../helpers/system-template-config.js';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';
import { createPromptTemplateRegistry } from '../../src/utils/prompt-api.js';
import { createAnalystOperationSurface } from '../../src/application/analyst-operation-surface.js';
import { publishTestProjectRuntime } from '../helpers/initial-project-fixture.js';
import { deterministicSummarySerialization } from '../helpers/summary-serialization.js';
import { CardService as ProductionCardService } from '../../src/cards/card-service.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';

const roots: string[] = [];
afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

const runtimeCurrent = () => ({ status: 'stopped' as const, currentCardId: null });

function buildSession(
  projectRoot: string,
  cardStore: CardServiceType,
  completeTurn: ReturnType<typeof jest.fn>,
  render: () => import('../../src/schemas/index.js').RenderedText,
  surface: InvocationSurface = { agentName: 'analyst', tools: new Map(), providers: [] },
): AnalystSession {
  return new AnalystSession({
    cardTypeVocabulary: ['project', 'goal'],
    sessionId: 'agent:analyst:global',
    agentName: 'analyst',
    modelParams: { temperature: 0, maxTokens: 1000 },
    capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true },
    candidateChain: [{ provider: 'test', account: null, model: 'test-model' }],
    routeUsableInputTokens: 80_000,
    promptTemplates: { render },
    restartCapability: { available: false },
    provider: scriptedAdmissionProvider(completeTurn),
    conversations: { projectRoot },
    compactionPolicy: testCompactionPolicy,
    compactor: {
      shouldCompact: () => false,
      compact: async () => {
        throw new Error('compaction must not run');
      },
    },
    summarizerProvider: unusedSummarizerProvider,
    cardStore,
    runtimeCurrent,
    runtimeProjectionChanged() {},
    createInvocationSurface: () => surface,
    shutdownProcesses: async () => {},
    fatalPort: testApplicationFatalPort,
  });
}

describe('Analyst project context', () => {
  it.each([
    ...['classic', 'classic-typed', 'paad-typed', 'classic-git', 'newloop', 'newloop2', 'lean'].map(profile => ({ profile, restartAvailable: false })),
    { profile: 'classic', restartAvailable: true },
  ])('prepares the selected $profile global role again with restartAvailable=$restartAvailable', async ({ profile, restartAvailable }) => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'analyst-selected-composition-'));
    roots.push(projectRoot);
    const template = resolveSystemTemplate(profile);
    const config = effectiveSaivageConfigSchema.parse(templateConfig(template));
    const configAuthority = createTestConfigAuthority(projectRoot, { config });
    const workflows = compileProjectWorkflows(config, {
      projectRoot, defaultPromptRoot: template.promptRoot,
    });
    publishTestProjectRuntime(projectRoot, workflows);
    const store = new ProductionCardService(projectRoot, workflows);
    const cardTypeVocabulary = [...workflows.cardTypes.keys()];
    const prompts = createPromptTemplateRegistry(workflows);
    const restartCapability = restartAvailable
      ? { available: true as const, port: {
        schedule: () => { throw new Error('restart must not execute'); },
        acknowledge: () => { throw new Error('restart must not execute'); },
      } }
      : { available: false as const };
    const processes = new ManagedProcessGroupRegistry();
    const surface = createAnalystOperationSurface({
      workflows, author: { kind: 'agent', agent: 'analyst' },
      allowedTools: workflows.analyst.tools.map(({ name }) => name),
      context: {
        projectRoot, configAuthority, store, sessionId: 'agent:analyst:global',
        retrieval: createObservedCollections(projectRoot),
        processRunner: {} as never,
        processScope: processes.createDirectScope(processes.rootScope, 'analyst-composition', 'operator_session'),
        mcpToolInvocation: {} as never,
        restartCapability, cardTypeVocabulary,
        runtime: { getStatus: () => ({ status: 'stopped', currentCardId: null }) },
        assertGlobalSourceWrite: () => { throw new Error('source writes not expected'); },
        captureExecutingLlmSnapshots: () => new Map(),
      } as never,
      submitNotification: async () => { throw new Error('no notification expected'); },
      cancelCard: async () => { throw new Error('no cancellation expected'); },
      currentProcessPosition: () => null,
    });
    let calls = 0;
    let initialSearch: ReturnType<typeof searchOffers>;
    let compactions = 0;
    const skillName = 'analyst-runtime-recovery';
    const procedure = readFileSync(new URL('../../docs/runbook/analyst-recovery.md', import.meta.url), 'utf8');
    const captureCompaction = profile === 'classic' && !restartAvailable;
    const lean = profile === 'lean';
    const imageTokens = lean ? imageEstimatedTokens({
      id: '00000000-0000-4000-8000-000000000001', mime_type: 'image/png',
      width: 1280, height: 720, byte_length: 65_536, sha256: '0'.repeat(64),
    }) : 0;
    const provider = scriptedAdmissionProvider(async (input) => {
      calls++;
      const expectedRole = prompts.render({ kind: 'global-agent' }, workflows.analyst.name, {
        vocabularySnippet: formatVocabularySnippet(cardTypeVocabulary),
      }).text;
      expect(input.systemPrompt).toBe(expectedRole);
      expect(input.tools).toEqual(surfaceToolDefinitions(surface));
      if (lean) {
        expect(input.tools.some(tool => tool.function.name === 'view_image')).toBe(true);
        expect(input.preparedCompaction!.triggerMessageThreshold).toBeGreaterThan(imageTokens);
        expect(input.preparedCompaction!.canonicalMessageHardCeiling).toBeGreaterThan(imageTokens);
      }
      const offers = searchOffers('global', input.tools, input.providerConversation.messages);
      if (calls === 1) initialSearch = structuredClone(offers);
      else expect(offers).toEqual(initialSearch);
      expect(input.tools.map((tool) => tool.function.name)).toEqual(
        workflows.analyst.tools.map((tool) => tool.name),
      );
      expect(input.compiledToolContracts).toEqual(surfaceToolContracts(surface));
      if (calls === 2) {
        const result = input.providerConversation.messages.find(row => row.kind === 'tool_result' && row.tool_call_id === 'inspect-cards');
        expect(result).toBeDefined();
        expect(JSON.parse(result!.content)).toMatchObject({ success: true });
      }
      expect(input.preparedContext!.prefix.instructionText).toBe(expectedRole);
      if (captureCompaction && calls === 3) expect(input.providerConversation.messages.some(
        row => row.kind === 'synthetic_context' && row.origin === 'history_summary',
      )).toBe(true);
      expect(input.preparedContext!.stableBlocks.map((block) => block.id)).toEqual([
        'analyst.project_tree',
        'analyst.workspace_focus',
      ]);
      const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
      if (directory) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, `analyst-${profile}-restart-${restartAvailable}-submission-turn-${calls}.json`),
          JSON.stringify(
            {
              profile, restartAvailable, agentName: input.agentName,
              ...(lean && { capacity: input.preparedCompaction, imageTokens }),
              sessionId: input.sessionId,
              systemPrompt: input.systemPrompt,
              tools: input.tools,
              compiledToolContracts: input.compiledToolContracts,
              preparedContext: input.preparedContext,
              providerConversation: input.providerConversation,
            },
            null,
            2,
          ),
        );
      }
      if (calls === 5 || calls === 7 || calls === 8) {
        const receipt = input.providerConversation.messages.find(row =>
          row.kind === 'tool_result' && row.tool_call_id === `skill-${calls - 1}`);
        expect(JSON.parse(receipt!.content)).toMatchObject({
          success: true,
          data: calls === 8 ? { skill_name: skillName, skill_content: procedure }
            : { skills: calls === 5 ? [] : [{ name: skillName }] },
        });
      }
      if ([4, 6, 7].includes(calls)) return {
        result: { kind: 'tool_calls', tool_calls: [{
          id: `skill-${calls}`, type: 'function',
          function: { name: 'skill', arguments: JSON.stringify(calls === 7 ? { name: skillName } : {}) },
        }] }, chatFinishControl: 'absent', provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
      if (calls === 1) return {
        result: { kind: 'tool_calls' as const, tool_calls: [{
          id: 'inspect-cards', type: 'function' as const,
          function: { name: 'list_cards', arguments: '{}' },
        }] }, chatFinishControl: 'absent', provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
      return {
        result: { kind: 'message' as const, content: 'Inspection complete.' },
        chatFinishControl: 'absent',
        provider_exchanges: [],
      } satisfies ProviderTurnCompletion;
    });
    const session = new AnalystSession({
      cardTypeVocabulary,
      sessionId: 'agent:analyst:global',
      agentName: workflows.analyst.name,
      modelParams: lean ? workflows.analyst.model : { temperature: 0, maxTokens: 1000 },
      capabilityRequest: { requiresTools: true, requiresExclusiveToolChoice: true, ...(lean && { requiresImages: true }) },
      candidateChain: [{ provider: 'test', account: null, model: 'test-model' }],
      routeUsableInputTokens: lean ? usableInputTokens(100_000, workflows.analyst.model.maxTokens, config.compaction.context_utilization_fraction) : 80_000,
      promptTemplates: prompts,
      restartCapability,
      provider,
      conversations: { projectRoot },
      compactionPolicy: lean ? config.compaction : captureCompaction ? { ...testCompactionPolicy, tail_fraction: 0.001 } : testCompactionPolicy,
      compactor: captureCompaction ? {
        shouldCompact: () => calls === 2 && compactions === 0,
        compact: async (input) => {
          const result = await testCompactor.compact(input);
          expect(result.kind).toBe('compacted');
          compactions++;
          return result;
        },
      } : testCompactor,
      summarizerProvider: captureCompaction ? {
        ...unusedSummarizerProvider,
        serializeSummaryRequest: deterministicSummarySerialization,
        completeTurn: async (input) => {
          const directory = process.env.SAIVAGE_TEST_COMPOSITION_EVIDENCE;
          if (directory) writeFileSync(join(directory, `analyst-classic-summary-orientation-${compactions}.json`), JSON.stringify({
            kind: 'actual compactor execution with scripted summarizer; not model judgment',
            input,
          }, null, 2));
          return { result: { kind: 'message', content: 'Inspection complete.' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
        },
        projectProviderExchange: () => {},
      } : unusedSummarizerProvider,
      cardStore: store,
      runtimeCurrent,
      runtimeProjectionChanged() {},
      createInvocationSurface: () => surface,
      shutdownProcesses: async () => {},
      fatalPort: testApplicationFatalPort,
    });
    await session.submit({ userContent: 'Inspect the project.', workspaceContext: { view: 'cockpit', entityId: 'project', refinement: { tab: 'overview' } } });
    await session.submit({ userContent: 'Inspect it again.' });
    expect(calls).toBe(3);
    if (captureCompaction) expect(compactions).toBe(1);
    if (!restartAvailable) {
      const request = { userContent: 'An earlier delivery was interrupted. Is its outcome known?' };
      await session.submit(request);
      expect(calls).toBe(5);
      const skills = join(projectRoot, '.saivage', 'skills');
      mkdirSync(skills, { recursive: true });
      writeFileSync(join(skills, `${skillName}.md`), procedure);
      writeFileSync(join(skills, 'index.json'), JSON.stringify([
        { name: skillName, file: `${skillName}.md`, target_agents: ['analyst'] },
      ]));
      await session.submit(request);
      expect(calls).toBe(8);
    }
  });

  it('derives the bounded orientation snapshot from one validated list without per-card parent reads', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'analyst-project-context-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const persisted = new CardService(projectRoot);
    const child = persisted.create({
      type: 'goal',
      parent: 'project',
      title: 'Child',
      bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
    });
    const retained = persisted.create({
      type: 'goal',
      parent: 'project',
      title: 'Retained tombstone',
      bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
    });
    const second = persisted.create({
      type: 'goal',
      parent: 'project',
      title: 'Second',
      bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
    });
    installRetainedChildOrder(projectRoot, persisted.read('project')!, [second.id, retained.id, child.id]);
    persisted.deleteSubtrees([retained.id], 'analyst');
    const listed = persisted.list();
    const list = jest.fn(() => listed);
    const getParent = jest.fn(() => {
      throw new Error('parent lookup must not run');
    });
    const cardStore = { list, getParent } as unknown as CardServiceType;
    const providerInputs: unknown[] = [];
    const completeTurn = jest.fn(async (input: unknown) => {
      providerInputs.push(input);
      return { result: { kind: 'message' as const, content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    });
    const render = jest.fn(() => ({ text: 'rendered prompt' }));

    await expect(
      buildSession(projectRoot, cardStore, completeTurn, render).submit({
        userContent: 'inspect cards',
      }),
    ).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });

    expect(list).toHaveBeenCalledTimes(1);
    expect(getParent).not.toHaveBeenCalled();
    const input = providerInputs[0] as {
      preparedContext: { stableBlocks: ReadonlyArray<{ id: string; content: string }> };
      providerConversation: {
        messages: ReadonlyArray<{
          kind: string;
          origin?: string;
          block_identity?: string;
          content: string;
        }>;
      };
    };
    const tree = input.preparedContext.stableBlocks[0]!;
    expect(tree.id).toBe('analyst.project_tree');
    expect(Buffer.byteLength(tree.content, 'utf8')).toBeLessThanOrEqual(
      ANALYST_ORIENTATION_MAX_BYTES,
    );
    const snapshot = JSON.parse(tree.content) as {
      root: { id: string; children?: Array<{ id: string }> };
      active_path: string[];
    };
    expect(snapshot.root.id).toBe('project');
    expect(snapshot.root.children?.map((node) => node.id)).toEqual([second.id, child.id]);
    expect(snapshot.active_path).toEqual([]);
    expect(
      input.providerConversation.messages.filter(
        (item) =>
          item.kind === 'synthetic_context' &&
          item.origin === 'dynamic' &&
          item.block_identity === tree.id &&
          item.content === tree.content,
      ),
    ).toHaveLength(1);
  });

  it('freezes the prepared invocation context with the project-tree dynamic block before ingress', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'analyst-prepared-context-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const persisted = new CardService(projectRoot);
    persisted.create({
      type: 'goal',
      parent: 'project',
      title: 'Child',
      bootstrap_content: 'brief',
      created_by: 'analyst', bootstrap_author: { kind: 'agent', agent: 'analyst' },
    });
    const render = jest.fn(() => ({ text: 'rendered prompt' }));
    const providerInputs: unknown[] = [];
    const completeTurn = jest.fn(async (input: unknown) => {
      providerInputs.push(input);
      return { result: { kind: 'message' as const, content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    });

    await expect(
      buildSession(projectRoot, persisted, completeTurn, render).submit({
        userContent: 'inspect cards',
      }),
    ).resolves.toMatchObject({ sessionId: 'agent:analyst:global' });

    const input = providerInputs[0] as {
      systemPrompt: string;
      providerConversation: {
        messages: ReadonlyArray<{
          kind: string;
          origin?: string;
          block_identity?: string;
          content: string;
        }>;
      };
      preparedContext: {
        prefix: { instructionText: string; terminalToolNames: readonly string[] };
        stableBlocks: ReadonlyArray<{
          id: string;
          content: string;
          storage: string;
          replacement: { kind: string; key: string; contentSha256: string };
        }>;
        preparedCompaction: unknown;
      };
    };
    expect(input.systemPrompt).toBe('rendered prompt');
    expect(input.preparedContext.prefix.instructionText).toBe('rendered prompt');
    expect(input.preparedContext.prefix.terminalToolNames).toEqual([]);
    expect(input.preparedContext.stableBlocks).toHaveLength(2);
    expect(input.preparedContext.stableBlocks[1]).toMatchObject({
      id: 'analyst.workspace_focus',
      storage: 'activation_local',
      audience: 'primary_and_summarizer',
    });
    const focus = input.preparedContext.stableBlocks[1]!;
    expect(
      input.providerConversation.messages.filter(
        (item) =>
          item.kind === 'synthetic_context' &&
          item.origin === 'dynamic' &&
          item.block_identity === focus.id &&
          item.content === focus.content,
      ),
    ).toHaveLength(1);
    const tree = input.preparedContext.stableBlocks[0]!;
    expect(tree.id).toBe('analyst.project_tree');
    expect(tree.storage).toBe('activation_local');
    expect(tree.replacement.kind).toBe('latest_snapshot');
    expect(tree.replacement.key).toBe('analyst.project_tree');
    expect(tree.replacement.contentSha256).toBe(sha256Hex(tree.content));
    expect(
      input.providerConversation.messages.filter(
        (item) =>
          item.kind === 'synthetic_context' &&
          item.block_identity === tree.id &&
          item.content === tree.content,
      ),
    ).toHaveLength(1);
  });

  it('refreshes focus on the next submission while keeping each prepared snapshot out of canonical source rows', async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), 'analyst-focus-refresh-'));
    roots.push(projectRoot);
    initProjectTree(projectRoot);
    const store = new CardService(projectRoot);
    const listed = store.list();
    const list = jest.fn(() => listed);
    const providerInputs: any[] = [];
    const completeTurn = jest.fn(async (input: unknown) => {
      providerInputs.push(input);
      return { result: { kind: 'message' as const, content: 'done' }, chatFinishControl: 'absent', provider_exchanges: [] } satisfies ProviderTurnCompletion;
    });
    const session = buildSession(
      projectRoot,
      { list } as unknown as CardServiceType,
      completeTurn,
      jest.fn(() => ({ text: 'prompt' })),
    );
    await session.submit({
      userContent: 'this card',
      workspaceContext: { view: 'cockpit', entityId: 'project', refinement: { tab: 'overview' } },
    });
    const first = providerInputs[0].preparedContext.stableBlocks[1].content;
    expect(JSON.parse(first).focus).toMatchObject({
      card_id: 'project',
      version_seq: listed[0]!.version_seq,
    });
    listed[0]!.version_seq += 1;
    await session.submit({
      userContent: 'still this card',
      workspaceContext: { view: 'cockpit', entityId: 'project', refinement: { tab: 'overview' } },
    });
    const second = providerInputs[1].preparedContext.stableBlocks[1].content;
    expect(JSON.parse(second).focus.version_seq).toBe(JSON.parse(first).focus.version_seq + 1);
    await session.submit({ userContent: 'no focus' });
    expect(JSON.parse(providerInputs[2].preparedContext.stableBlocks[1].content).focus).toBe(
      'no_focus',
    );
    expect(list).toHaveBeenCalledTimes(3);
    const rows = readConversation(projectRoot, 'agent:analyst:global').sourceRows;
    expect(rows.filter((row) => row.role === 'user').map((row) => row.content)).toEqual([
      'this card',
      'still this card',
      'no focus',
    ]);
    expect(rows.some((row) => row.content.includes('workspace_focus'))).toBe(false);
  });
});
import { installRetainedChildOrder } from '../helpers/retained-child-order.js';
