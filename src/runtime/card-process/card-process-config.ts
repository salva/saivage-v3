import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_SYSTEM_TEMPLATE, resolveSystemTemplate } from '../../config/index.js';
import type { AgentName, RenderedText } from '../../schemas/index.js';
import { genericRecordDefinition, parseRecordName, type RecordName } from '../../schemas/index.js';
import type {
  CardTypeSource,
  RecordDeclaration,
  DurablePromptDeclaration,
  SaivageConfig,
  RouteReasoningEffort,
  StaticPromptDeclaration,
} from '../../schemas/index.js';
import { parseCardTypeName, type CardStatus, type CardTypeName } from '../../schemas/index.js';
import { validateCompiledActorTable } from '../micro-actor/micro-actor.js';
import {
  compilePromptTemplate,
  renderCompiledPrompt,
  type AgentPromptHost,
  type CompiledPromptTemplate,
  type ProcessPromptHost,
  type PromptHost,
} from '../../utils/prompt-api.js';
import {
  capabilityRequestForTools,
  OVERSIGHT_ALLOWED_TOOL_NAMES,
  usableInputTokens,
  zodToJsonSchemaMini,
  type Candidate,
  type CapabilityRequest,
  type EffectiveProviderCapabilities,
  type ToolDefinition as LlmToolDefinition,
} from '../../contracts/index.js';
import {
  BoundAgentToolSet,
  effectiveCardNodeToolReferences,
  resolveRuntimeTool,
  toolAllowsSelfRecord,
  type CompiledToolReference,
} from '../../tools/tool-api.js';
import { z } from 'zod';
import { TERMINAL_RESULT_TOOL_NAME } from '../../contracts/index.js';
import {
  compileOperations,
  type OperationDefinition,
  type OperationPlugin,
  type OperationFields,
} from './operation-contract.js';
import { shellRunOperation } from './shell-operation.js';
import { qualityOperationPlugin } from './quality-operations.js';
import { qualityToolNames, type QualityToolBindings } from '../../schemas/index.js';
import { gitWorkflowSchema, type GitWorkflowInput } from '../../schemas/index.js';
import {
  compileActionExecution,
  compileDataFields,
  compileInputBindings,
  compileEdgeInputs,
  validateInputBindings,
  validateIncomingInputs,
  validateRouteTest,
  type CompiledActionExecution,
  type InputBindings,
  type EdgeInputs,
  type RouteTest,
} from './operation-routing.js';

interface WorkflowModelRouting {
  resolveModels(ids: readonly string[], request: CapabilityRequest): Candidate[];
}

interface WorkflowProviderCapabilities {
  getEffectiveCapabilities(candidate: Candidate): EffectiveProviderCapabilities;
}

export type CardProcessEntry = 'BACKLOG' | 'CHANGED' | 'BLOCKED' | 'STOPPED';
type CardProcessTerminal = 'DONE' | 'BLOCKED' | 'FAILED';
export type ProcessPromptId = string & { readonly __processPromptId: unique symbol };
type RecordRequirementMode = 'clean' | 'continue';
type RecordRequirementGate = 'exists' | 'updated';
type PromptArtifactSource = 'override-card' | 'override-shared' | 'bundled-card' | 'bundled-shared';
type PromptArtifactObservation = Readonly<{ source: PromptArtifactSource; path: string }>;
type CompiledAgentPrompt = Readonly<{
  source: PromptArtifactSource;
  reference: string;
  path: string;
  compiled: CompiledPromptTemplate;
}>;
type CompiledProcessPrompt = RenderedText &
  Readonly<{
    reference: ProcessPromptId;
    source: PromptArtifactSource;
    path: string;
  }>;
export interface WorkflowCompileOptions {
  readonly operationPlugins?: readonly OperationPlugin[];
  readonly projectRoot?: string;
  readonly defaultPromptRoot?: string;
  readonly artifactObserver?: (artifact: PromptArtifactObservation) => void;
}
type PromptRoots = Readonly<{
  nativeGit: boolean;
  defaultRoot: string;
  overrideRoot: string | undefined;
  artifactObserver: ((artifact: PromptArtifactObservation) => void) | undefined;
  agentCache: Map<string, CompiledAgentPrompt>;
}>;

type CompiledRecordDefinition = Readonly<
  Omit<RecordDeclaration, 'initialization'> & {
    name: RecordName;
    declared: boolean;
    initialization: Readonly<{
      format_version: 1;
      template: string;
      compiled: CompiledPromptTemplate;
    }> | null;
  }
>;
type CompiledAgentContract = Readonly<{
  name: AgentName;
  prompt: StaticPromptDeclaration;
  tools: readonly CompiledToolReference[];
  qualityTools?: Readonly<QualityToolBindings>;
  modelRoute: string;
  model: Readonly<{
    orderedModelIds: readonly string[];
    temperature: number;
    reasoningEffort?: RouteReasoningEffort;
    maxTokens: number;
  }>;
  skills: boolean;
  session: 'global' | 'card';
  projectDescendantDelivery?: 'on_demand';
}>;
type CompiledRecordRequirement = Readonly<{
  definition: CompiledRecordDefinition;
  mode: RecordRequirementMode;
  gate: RecordRequirementGate;
}>;
type CompiledDescendantContext = Readonly<{
  delivery: 'inventory' | 'on_demand';
  records: readonly CompiledRecordDefinition[];
  requireUnchangedUntilAccept: boolean;
}>;
type CompiledTerminalBehavior = Readonly<{
  promotion: Readonly<{ kind: 'current' } | { kind: 'latest-node'; nodeId: string }>;
  exportRecords: readonly CompiledRecordDefinition[];
}>;
export type CompiledPromptDeclaration = Readonly<{
  promptId: ProcessPromptId;
  compactable: boolean;
  compactionKey?: string;
}>;
type CompiledRecordPrompt = Readonly<{
  continuingOwn: boolean;
  record: RecordName;
  selection: 'accepted' | 'effective';
  presence: 'required' | 'optional';
  prompt: CompiledPromptDeclaration;
  artifact: Readonly<{
    source: PromptArtifactSource;
    path: string;
    compiled: CompiledPromptTemplate;
  }>;
}>;
type ProcessTransitionSemantic =
  | Readonly<{ kind: 'native-correction-entry' }>
  | Readonly<{ kind: 'native-correction-return'; entry: CardProcessEntry }>
  | Readonly<{ kind: 'native-correction-outcome'; outcome: 'blocked' | 'failed' }>
  | Readonly<{ kind: 'activation' }>
  | Readonly<{ kind: 'entry-route'; prompt: CompiledPromptDeclaration | null }>
  | Readonly<{
      kind: 'configured-outcome';
      outcome: string;
      routeId: string;
      test: RouteTest | null;
      inputs: EdgeInputs;
      prompt: CompiledPromptDeclaration | null;
      terminalBehavior: CompiledTerminalBehavior | null;
    }>
  | Readonly<{
      kind: 'configured-pending-notifications';
      outcome: string;
      routeId: string;
      prompt: CompiledPromptDeclaration;
    }>
  | Readonly<{ kind: 'notification-interrupt'; prompt: CompiledPromptDeclaration }>
  | Readonly<{ kind: 'runtime-terminal'; cause: 'failed' | 'blocked' }>;
export type CompiledProcessTransition = Readonly<{
  targetStateId: string;
  reenter: boolean;
  semantic: ProcessTransitionSemantic;
}>;
type ProcessStateBase = Readonly<{
  on: ReadonlyMap<string, CompiledProcessTransition>;
  isTerminal: boolean;
  isParked: boolean;
}>;
export type CompiledNodeContract = ProcessStateBase &
  Readonly<{
    kind: 'node';
    nodeId: string;
    outputRecord: CompiledRecordDefinition | null;
    recordPrompts: readonly CompiledRecordPrompt[];
    requirements: readonly CompiledRecordRequirement[];
    initializeRecords: readonly CompiledRecordDefinition[];
    descendantContext: CompiledDescendantContext | null;
    childCreationTypes: ReadonlySet<CardTypeName>;
    childActivationTypes: ReadonlySet<CardTypeName>;
    readableRecords: ReadonlyMap<RecordName, CompiledRecordDefinition>;
  }> &
  (
    | Readonly<{ purpose: 'product'; execution: CompiledAgentExecution | CompiledActionExecution }>
    | Readonly<{ purpose: 'git-correction'; execution: CompiledAgentExecution }>
  );
type CompiledAgentExecution = Readonly<{
  kind: 'agent';
  agent: CompiledAgentContract;
  selectedAgentPrompt: CompiledAgentPrompt;
  prompt: CompiledPromptDeclaration;
  correctionPrompt: CompiledPromptDeclaration;
  dataInputs: OperationFields;
  inputs: InputBindings;
}>;
export function requireAgentExecution(node: CompiledNodeContract): CompiledAgentExecution {
  if (node.execution.kind !== 'agent')
    throw new Error(`Node '${node.nodeId}' requires agent execution.`);
  return node.execution;
}
type CompiledProcessState =
  | (ProcessStateBase & Readonly<{ kind: 'ready' }>)
  | (ProcessStateBase & Readonly<{ kind: 'entry'; entry: CardProcessEntry }>)
  | CompiledNodeContract
  | (ProcessStateBase & Readonly<{ kind: 'terminal'; terminal: CardProcessTerminal }>);
export type ProcessPosition =
  | Readonly<{ cardType: CardTypeName; stateId: string; kind: 'ready' }>
  | Readonly<{ cardType: CardTypeName; stateId: string; kind: 'entry'; entry: CardProcessEntry }>
  | Readonly<{
      cardType: CardTypeName;
      stateId: string;
      kind: 'node';
      nodeId: string;
      executionOrdinal: number;
    }>
  | Readonly<{
      cardType: CardTypeName;
      stateId: string;
      kind: 'terminal';
      terminal: CardProcessTerminal;
    }>;
export interface CompiledCardTypeWorkflow {
  readonly afterActivationCommit: Readonly<{
    statuses: readonly ('done' | 'blocked' | 'failed')[];
    execution: CompiledActionExecution;
  }> | null;
  readonly cardType: CardTypeName;
  readonly cardSessionAgentNames: ReadonlySet<AgentName>;
  readonly notificationRecipient: AgentName;
  readonly planningNotificationTarget: boolean;
  readonly permittedChildTypes: ReadonlySet<CardTypeName>;
  readonly records: ReadonlyMap<RecordName, CompiledRecordDefinition>;
  readonly bootstrapRecord: CompiledRecordDefinition;
  readonly initialStateId: 'lifecycle:ready';
  readonly states: ReadonlyMap<string, CompiledProcessState>;
  readonly processPrompts: ReadonlyMap<ProcessPromptId, CompiledProcessPrompt>;
}
type SelectedGlobalParticipant = Readonly<{
  agent: CompiledAgentContract;
  prompt: CompiledAgentPrompt;
}>;
export interface CompiledProjectWorkflows {
  readonly gitPolicy: GitWorkflowPolicy | null;
  readonly operations: ReadonlyMap<string, OperationDefinition>;
  readonly analyst: CompiledAgentContract;
  readonly analystPrompt: CompiledAgentPrompt;
  readonly oversight: CompiledAgentContract;
  readonly oversightPrompt: CompiledAgentPrompt;
  readonly selectedGlobalParticipants: ReadonlyMap<AgentName, SelectedGlobalParticipant>;
  readonly agents: ReadonlyMap<AgentName, CompiledAgentContract>;
  readonly cardTypes: ReadonlyMap<CardTypeName, CompiledCardTypeWorkflow>;
  readonly cardTypeVocabulary: readonly CardTypeName[];
}
export type BoundAgentContract = Readonly<{
  contract: CompiledAgentContract;
  candidateChain: readonly Candidate[];
  routeUsableInputTokens: number;
  toolSet: BoundAgentToolSet;
  capabilityRequest: CapabilityRequest;
}>;
export interface CompiledRuntimeWorkflows extends CompiledProjectWorkflows {
  readonly internalAnalystEnabled: boolean;
  readonly runtimeBound: true;
  readonly agentBindings: ReadonlyMap<AgentName, BoundAgentContract>;
}

const IDENTIFIER = /^[a-z][a-z0-9-]{0,63}$/u;
const OUTCOME_IDENTIFIER = /^[a-z][a-z0-9_-]{0,63}$/u;
const ENTRY_PORTS = ['BACKLOG', 'CHANGED', 'BLOCKED', 'STOPPED'] as const;
const GIT_CORRECTION_NODE_ID = 'git-rebase-correction';
const TERMINAL_PORTS = ['DONE', 'BLOCKED', 'FAILED'] as const;
export const EMIT_RESULT_SUMMARY_MAX_CHARS = 2000;
const EMIT_RESULT_SUMMARY_DESCRIPTION = `After trimming leading and trailing whitespace, the summary must be a nonempty string of at most ${EMIT_RESULT_SUMMARY_MAX_CHARS} UTF-16 code units.`;

class ImmutableMap<K, V> implements ReadonlyMap<K, V> {
  readonly #values: Map<K, V>;
  constructor(entries: Iterable<readonly [K, V]>) {
    this.#values = new Map(entries);
    Object.freeze(this);
  }
  get size() {
    return this.#values.size;
  }
  get(key: K) {
    return this.#values.get(key);
  }
  has(key: K) {
    return this.#values.has(key);
  }
  entries() {
    return this.#values.entries();
  }
  keys() {
    return this.#values.keys();
  }
  values() {
    return this.#values.values();
  }
  forEach(callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown) {
    for (const [k, v] of this.#values) callbackfn.call(thisArg, v, k, this);
  }
  [Symbol.iterator]() {
    return this.#values[Symbol.iterator]();
  }
  get [Symbol.toStringTag]() {
    return 'ImmutableMap';
  }
}
class ImmutableSet<T> implements ReadonlySet<T> {
  readonly #values: Set<T>;
  constructor(values: Iterable<T>) {
    this.#values = new Set(values);
    Object.freeze(this);
  }
  get size() {
    return this.#values.size;
  }
  has(value: T) {
    return this.#values.has(value);
  }
  entries() {
    return this.#values.entries();
  }
  keys() {
    return this.#values.keys();
  }
  values() {
    return this.#values.values();
  }
  forEach(callbackfn: (value: T, value2: T, set: ReadonlySet<T>) => void, thisArg?: unknown) {
    for (const value of this.#values) callbackfn.call(thisArg, value, value, this);
  }
  [Symbol.iterator]() {
    return this.#values[Symbol.iterator]();
  }
  get [Symbol.toStringTag]() {
    return 'ImmutableSet';
  }
}
const immutableMap = <K, V>(entries: Iterable<readonly [K, V]>): ReadonlyMap<K, V> =>
  new ImmutableMap(entries);
const immutableSet = <T>(values: Iterable<T>): ReadonlySet<T> => new ImmutableSet(values);
function defaultSystemTemplatePromptRoot(): string {
  return resolveSystemTemplate(DEFAULT_SYSTEM_TEMPLATE).promptRoot;
}
function promptRoots(options: WorkflowCompileOptions, nativeGit: boolean): PromptRoots {
  return {
    nativeGit,
    defaultRoot:
      options.defaultPromptRoot ??
      (nativeGit
        ? resolveSystemTemplate('classic-git').promptRoot
        : defaultSystemTemplatePromptRoot()),
    overrideRoot: options.projectRoot
      ? join(options.projectRoot, '.saivage', 'config', 'prompts')
      : undefined,
    artifactObserver: options.artifactObserver,
    agentCache: new Map(),
  };
}
function readUtf8(path: string): string {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  if (text.trim().length === 0)
    throw new Error(`Prompt artifact '${path}' must contain non-whitespace UTF-8 text.`);
  return text;
}
function readOptional(path: string): string | null {
  try {
    return readUtf8(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
type PromptPurpose = 'agents' | 'process' | 'fragments';
type SelectedPrompt = Readonly<{ source: PromptArtifactSource; path: string; text: string }>;
function selectPrompt(
  purpose: PromptPurpose,
  host: PromptHost,
  reference: string,
  roots: PromptRoots,
): SelectedPrompt {
  const candidates: Array<readonly [PromptArtifactSource, string]> = [];
  if (roots.overrideRoot) {
    if (host.kind !== 'global-agent')
      candidates.push([
        'override-card',
        join(roots.overrideRoot, purpose, host.cardType, `${reference}.md`),
      ]);
    candidates.push([
      'override-shared',
      join(roots.overrideRoot, purpose, '_shared', `${reference}.md`),
    ]);
  }
  if (host.kind !== 'global-agent')
    candidates.push([
      'bundled-card',
      join(roots.defaultRoot, purpose, host.cardType, `${reference}.md`),
    ]);
  candidates.push([
    'bundled-shared',
    join(roots.defaultRoot, purpose, '_shared', `${reference}.md`),
  ]);
  for (const [source, path] of candidates) {
    const text = readOptional(path);
    if (text !== null) {
      roots.artifactObserver?.(Object.freeze({ source, path: resolve(path) }));
      return Object.freeze({ source, path, text });
    }
  }
  const [source, path] = candidates[candidates.length - 1]!;
  const text = readUtf8(path);
  roots.artifactObserver?.(Object.freeze({ source, path: resolve(path) }));
  return Object.freeze({ source, path, text });
}
function compileSelected(
  host: AgentPromptHost,
  name: AgentName,
  reference: string,
  roots: PromptRoots,
): CompiledAgentPrompt {
  const cacheKey =
    host.kind === 'global-agent'
      ? `${host.kind}/${reference}`
      : `${host.kind}/${host.cardType}/${reference}`;
  const cached = roots.agentCache.get(cacheKey);
  if (cached) return cached;
  const selected = selectPrompt('agents', host, reference, roots);
  const requiredFragment = host.kind === 'global-agent' ? 'native-global' : 'native-source';
  let selectedNativeCapability = false;
  const compiled = compilePromptTemplate({
    host,
    name,
    path: selected.path,
    text: selected.text,
    resolveFragment: (id) => {
      if (id === requiredFragment) selectedNativeCapability = true;
      const fragment = selectPrompt('fragments', host, id, roots);
      return { path: fragment.path, text: fragment.text };
    },
  });
  if (roots.nativeGit && !selectedNativeCapability)
    throw new Error(
      `Native Git agent '${name}' must include the '${requiredFragment}' capability fragment.`,
    );
  const artifact = Object.freeze({
    source: selected.source,
    reference,
    path: selected.path,
    compiled,
  });
  roots.agentCache.set(cacheKey, artifact);
  return artifact;
}
function selectAgentPrompt(
  host: AgentPromptHost,
  agent: CompiledAgentContract,
  roots: PromptRoots,
): CompiledAgentPrompt {
  return compileSelected(host, agent.name, agent.prompt.reference, roots);
}
function selectProcessPrompt(
  cardType: CardTypeName,
  id: ProcessPromptId,
  roots: PromptRoots,
): CompiledProcessPrompt {
  const host: ProcessPromptHost = { kind: 'process', cardType };
  const selected = selectPrompt('process', host, id, roots);
  const compiled = compilePromptTemplate({
    host,
    name: id,
    path: selected.path,
    text: selected.text,
    resolveFragment: (fragmentId) => {
      const fragment = selectPrompt('fragments', host, fragmentId, roots);
      return { path: fragment.path, text: fragment.text };
    },
  });
  return Object.freeze({
    reference: id,
    source: selected.source,
    path: selected.path,
    ...renderCompiledPrompt(host, id, compiled, { cardType }),
  });
}
function identifier(value: string, location: string): string {
  if (!IDENTIFIER.test(value))
    throw new Error(`${location} must be a lowercase identifier of at most 64 characters.`);
  return value;
}
function promptId(value: string, location: string): ProcessPromptId {
  return identifier(value, location) as ProcessPromptId;
}
function compilePromptDeclaration(
  value: DurablePromptDeclaration | StaticPromptDeclaration,
  location: string,
): CompiledPromptDeclaration {
  return Object.freeze({
    promptId: promptId(value.reference, `${location}.reference`),
    compactable: value.compactable,
    ...('compaction_key' in value && value.compaction_key !== undefined
      ? { compactionKey: value.compaction_key }
      : {}),
  });
}
function outcomeIdentifier(value: string, location: string): string {
  if (!OUTCOME_IDENTIFIER.test(value))
    throw new Error(`${location} must be a lowercase outcome identifier of at most 64 characters.`);
  return value;
}
const nodeState = (id: string) => `node:${id}`;
const entryState = (entry: CardProcessEntry) => `entry:${entry}`;
const terminalState = (terminal: CardProcessTerminal) => `terminal:${terminal}`;
export function cardProcessEntryForStatus(status: CardStatus): CardProcessEntry | null {
  if (status === 'backlog') return 'BACKLOG';
  if (status === 'changed') return 'CHANGED';
  if (status === 'blocked') return 'BLOCKED';
  if (status === 'stopped') return 'STOPPED';
  return null;
}

function resolveRoute(config: SaivageConfig, name: string): readonly string[] {
  const route = config.models.routes[name];
  if (!route) throw new Error(`models.routes.${name} is missing.`);
  if (route.candidates) {
    if (new Set(route.candidates).size !== route.candidates.length)
      throw new Error(`models.routes.${name}.candidates contains a duplicate.`);
    return Object.freeze([...route.candidates]);
  }
  const profile = config.models.profiles[route.profile!];
  if (!profile)
    throw new Error(`models.routes.${name}.profile references missing profile '${route.profile}'.`);
  const candidates = [...profile.preferred, ...profile.allowed];
  if (candidates.length === 0)
    throw new Error(`models.routes.${name}.profile resolves to no candidates.`);
  if (new Set(candidates).size !== candidates.length)
    throw new Error(`models.profiles.${route.profile} contains a duplicate candidate.`);
  return Object.freeze(candidates);
}
function expandModelOrder(config: SaivageConfig, routeName: string): readonly string[] {
  const emitted = new Set<string>();
  const ordered: string[] = [];
  const append = (model: string) => {
    if (!emitted.has(model)) {
      emitted.add(model);
      ordered.push(model);
    }
  };
  for (const model of resolveRoute(config, routeName)) {
    append(model);
    const group = config.models.equivalents.find((candidate) => candidate.includes(model));
    if (group) for (const equivalent of group) if (equivalent !== model) append(equivalent);
    const failover = config.models.failover[model];
    if (failover) for (const candidate of failover) append(candidate);
  }
  return Object.freeze(ordered);
}
export function agentCanWriteRecord(agent: CompiledAgentContract, name: RecordName): boolean {
  return agent.tools.some(
    (tool) => (tool.name === 'write' || tool.name === 'edit') && toolAllowsSelfRecord(tool, name),
  );
}

export class MissingAgentModelRouteError extends Error {
  constructor() {
    super(
      "Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes.",
    );
  }
}

function compileAgents(config: SaivageConfig): ReadonlyMap<AgentName, CompiledAgentContract> {
  const result: Array<readonly [AgentName, CompiledAgentContract]> = [];
  for (const [rawName, source] of Object.entries(config.agents)) {
    const name = rawName as AgentName;
    const selectedNames = source.capabilities.grants.flatMap((grant) => grant.tools);
    for (const tool of qualityToolNames)
      if (selectedNames.includes(tool) !== (source.quality_tools?.[tool] !== undefined))
        throw new Error(
          `agents.${name}: quality tool '${tool}' requires both its selected grant and binding.`,
        );
    const duplicate = new Set<string>();
    const tools: CompiledToolReference[] = [];
    for (const grant of source.capabilities.grants)
      for (const tool of grant.tools) {
        if (
          tool === 'queue_notification' &&
          (source.session !== 'global' ||
            (name !== config.analyst_agent && name !== config.oversight.agent))
        )
          throw new Error(
            `agents.${name}.capabilities may select queue_notification only for the configured Analyst or Oversight.`,
          );
        if (duplicate.has(tool))
          throw new Error(`agents.${name}.capabilities contains duplicate '${tool}'.`);
        duplicate.add(tool);
        tools.push(resolveRuntimeTool(source.session, tool, grant.resources));
      }
    const qualityTools =
      source.quality_tools === undefined ? undefined : structuredClone(source.quality_tools);
    if (qualityTools) {
      for (const tool of qualityToolNames) {
        const binding = qualityTools[tool];
        if (!binding) continue;
        Object.freeze(binding.source_paths);
        Object.freeze(binding.exclusions);
        Object.freeze(binding);
      }
      Object.freeze(qualityTools);
    }
    if (source.skills !== tools.some((tool) => tool.name === 'skill'))
      throw new Error(`agents.${name}.skills must agree with the skill tool.`);
    if (!Object.hasOwn(config.models.routes, source.model_route))
      throw new MissingAgentModelRouteError();
    const route = config.models.routes[source.model_route]!;
    result.push([
      name,
      Object.freeze({
        name,
        prompt: source.prompt,
        tools: Object.freeze(tools),
        ...(qualityTools ? { qualityTools } : {}),
        modelRoute: source.model_route,
        model: Object.freeze({
          orderedModelIds: expandModelOrder(config, source.model_route),
          temperature: route.temperature,
          ...(route.reasoning_effort === undefined
            ? {}
            : { reasoningEffort: route.reasoning_effort }),
          maxTokens: route.max_tokens,
        }),
        skills: source.skills,
        session: source.session,
        ...(source.project_descendant_delivery
          ? { projectDescendantDelivery: source.project_descendant_delivery }
          : {}),
      }),
    ]);
  }
  return immutableMap(result);
}

type PendingNotificationsEdgeDraft = Readonly<{
  targetStateId: string;
  targetNodeId: string;
  prompt: CompiledPromptDeclaration;
}>;
type ProcessEdgeDraft = Readonly<{
  outcome: string;
  routeId: string;
  test: RouteTest | null;
  inputs: EdgeInputs;
  targetStateId: string;
  targetNodeId: string | null;
  prompt: CompiledPromptDeclaration | null;
  terminalBehavior: CompiledTerminalBehavior | null;
  pendingNotifications: PendingNotificationsEdgeDraft | null;
}>;
type ProcessNodeDraft = Readonly<{
  nodeId: string;
  execution: CompiledAgentExecution | CompiledActionExecution;
  outputRecord: CompiledRecordDefinition | null;
  recordPrompts: readonly CompiledRecordPrompt[];
  requirements: readonly CompiledRecordRequirement[];
  initializeRecords: readonly CompiledRecordDefinition[];
  descendantContext: CompiledDescendantContext | null;
  edges: ReadonlyMap<string, ProcessEdgeDraft>;
  childCreationTypes: ReadonlySet<CardTypeName>;
  childActivationTypes: ReadonlySet<CardTypeName>;
}>;
type CardTypeCompileDraft = Readonly<{
  afterActivationCommit: CompiledCardTypeWorkflow['afterActivationCommit'];
  cardType: CardTypeName;
  location: string;
  notificationRecipient: AgentName;
  permittedChildTypes: ReadonlySet<CardTypeName>;
  records: ReadonlyMap<RecordName, CompiledRecordDefinition>;
  bootstrapRecord: CompiledRecordDefinition;
  nodes: ReadonlyMap<string, ProcessNodeDraft>;
  entries: ReadonlyMap<
    CardProcessEntry,
    Readonly<{ targetNodeId: string; prompt: CompiledPromptDeclaration | null }>
  >;
}>;

function compileCardTypeInputs(
  cardType: CardTypeName,
  source: CardTypeSource,
  agents: ReadonlyMap<AgentName, CompiledAgentContract>,
  roots: PromptRoots,
  configuredCardTypes: ReadonlySet<CardTypeName>,
  operations: ReadonlyMap<string, OperationDefinition>,
): CardTypeCompileDraft {
  const location = `card_types.${cardType}`;
  const notificationRecipient = source.workflow.notification_recipient;
  const recipientAgent = agents.get(notificationRecipient);
  if (!recipientAgent)
    throw new Error(
      `${location}.workflow.notification_recipient references missing agent '${notificationRecipient}'.`,
    );
  if (recipientAgent.session !== 'card')
    throw new Error(`${location}.workflow.notification_recipient must use card session scope.`);
  const children = new Set<CardTypeName>();
  for (const child of source.permitted_child_types) {
    if (child === 'project')
      throw new Error(`${location}.permitted_child_types cannot contain project.`);
    if (children.has(child))
      throw new Error(`${location}.permitted_child_types contains duplicate '${child}'.`);
    if (!configuredCardTypes.has(child))
      throw new Error(`${location}.permitted_child_types references missing card type '${child}'.`);
    children.add(child);
  }
  const permittedChildTypes = immutableSet(children);
  const recordEntries: Array<readonly [RecordName, CompiledRecordDefinition]> = [];
  let bootstrapRecord: CompiledRecordDefinition | null = null;
  for (const [rawName, value] of Object.entries(source.records)) {
    const name = parseRecordName(rawName);
    const initialization = value.initialization
      ? Object.freeze({
          format_version: 1 as const,
          template: value.initialization.template,
          compiled: compilePromptTemplate({
            host: { kind: 'record-initializer', cardType },
            name,
            path: `${location}.records.${name}.initialization.template`,
            text: value.initialization.template,
            resolveFragment: (id) =>
              selectPrompt('fragments', { kind: 'record-initializer', cardType }, id, roots),
          }),
        })
      : null;
    if (initialization) {
      if (value.bootstrap)
        throw new Error(`${location}.records.${name}: bootstrap initialization is forbidden.`);
    }
    const definition = Object.freeze({
      name,
      format: value.format,
      schema: value.schema,
      bootstrap: value.bootstrap,
      declared: true,
      initialization,
    });
    recordEntries.push([name, definition]);
    if (value.bootstrap) {
      if (bootstrapRecord)
        throw new Error(`${location}.records must contain exactly one bootstrap record.`);
      bootstrapRecord = definition;
    }
  }
  if (!bootstrapRecord)
    throw new Error(`${location}.records must contain exactly one bootstrap record.`);
  const records = immutableMap(recordEntries);
  const nodes = new Map<string, ProcessNodeDraft>();
  for (const [rawNodeId, node] of Object.entries(source.workflow.nodes)) {
    const nodeId = identifier(rawNodeId, `${location}.workflow.nodes key`);
    const selection = node.execution;
    const actionExecution =
      selection.kind === 'action' ? compileActionExecution(selection, operations, 'node') : null;
    const outputRecord = node.output_record === undefined ? null : records.get(node.output_record);
    if (node.output_record !== undefined) {
      if (!actionExecution || actionExecution.operation.output === null)
        throw new Error(`Node '${nodeId}' output_record requires an action with declared output.`);
      if (!outputRecord || outputRecord.bootstrap)
        throw new Error(`Node '${nodeId}' output_record requires a declared nonbootstrap record.`);
      const requirement = node.records[node.output_record];
      if (requirement?.mode !== 'continue' || requirement.gate !== 'updated')
        throw new Error(`Node '${nodeId}' output_record requires continue/updated.`);
    }
    const agent = selection.kind === 'agent' ? agents.get(selection.agent) : null;
    if (selection.kind === 'agent' && !agent)
      throw new Error(
        `${location}.workflow.nodes.${nodeId}.agent references missing agent '${selection.agent}'.`,
      );
    if (agent && agent.session !== 'card')
      throw new Error(`${location}.workflow.nodes.${nodeId}.agent must use card session scope.`);
    if (
      selection.kind === 'action' &&
      (node.initialize_records !== undefined ||
        node.record_prompts !== undefined ||
        node.descendant_context !== undefined)
    )
      throw new Error(
        `Action '${nodeId}' cannot initialize records or declare agent record/descendant prompts.`,
      );
    const requirements: Array<CompiledRecordRequirement> = [];
    const initializeRecords = (node.initialize_records ?? []).map((name) => {
      const definition = records.get(parseRecordName(name));
      if (!definition?.initialization || definition.bootstrap)
        throw new Error(
          `${location}.workflow.nodes.${nodeId}.initialize_records requires a declared nonbootstrap initializer: '${name}'.`,
        );
      if (
        !agent ||
        !agentCanWriteRecord(agent, name) ||
        !agent.tools.some((tool) => tool.name === 'write' && toolAllowsSelfRecord(tool, name))
      )
        throw new Error(
          `${location}.workflow.nodes.${nodeId}.initialize_records '${name}' requires a matching self write capability.`,
        );
      return definition;
    });
    for (const [rawRecord, requirement] of Object.entries(node.records)) {
      const name = parseRecordName(rawRecord);
      const definition = records.get(name) ?? genericRecordDefinition(name);
      if (
        !agent &&
        name !== outputRecord?.name &&
        (requirement.mode !== 'continue' || requirement.gate !== 'exists')
      )
        throw new Error(`Action '${nodeId}' records require continue/exists accepted records.`);
      if (agent && !agentCanWriteRecord(agent, name))
        throw new Error(
          `${location}.workflow.nodes.${nodeId}.records.${name} requires matching self write/edit capability.`,
        );
      const requiresWrite = requirement.mode === 'clean' || requirement.gate === 'updated';
      if (
        requiresWrite &&
        agent &&
        !agent.tools.some((tool) => tool.name === 'write' && toolAllowsSelfRecord(tool, name))
      )
        throw new Error(
          `${location}.workflow.nodes.${nodeId}.records.${name} (${requirement.mode} + ${requirement.gate}) requires the write tool.`,
        );
      requirements.push(
        Object.freeze({ definition, mode: requirement.mode, gate: requirement.gate }),
      );
    }
    const edges = new Map<string, ProcessEdgeDraft>();
    const execution: CompiledAgentExecution | CompiledActionExecution =
      selection.kind === 'action'
        ? actionExecution!
        : Object.freeze({
            kind: 'agent',
            agent: agent!,
            selectedAgentPrompt: selectAgentPrompt(
              { kind: 'workflow-agent', cardType },
              agent!,
              roots,
            ),
            prompt: compilePromptDeclaration(
              selection.prompt,
              `${location}.workflow.nodes.${nodeId}.execution.prompt`,
            ),
            correctionPrompt: compilePromptDeclaration(
              selection.correction_prompt,
              `${location}.workflow.nodes.${nodeId}.execution.correction_prompt`,
            ),
            dataInputs: compileDataFields(selection.data_inputs ?? {}),
            inputs: compileInputBindings(selection.inputs ?? {}),
          });
    if (execution.kind === 'agent') validateInputBindings(execution.dataInputs, execution.inputs);
    if (
      execution.kind === 'action' &&
      (Object.keys(node.edges).length !== Object.keys(execution.operation.outcomes).length ||
        Object.keys(execution.operation.outcomes).some(
          (outcome) => !Object.hasOwn(node.edges, outcome),
        ))
    )
      throw new Error(`Action '${nodeId}' must configure every exact operation outcome.`);
    for (const [rawOutcome, configuredEdge] of Object.entries(node.edges)) {
      const outcome = outcomeIdentifier(
        rawOutcome,
        `${location}.workflow.nodes.${nodeId}.edges key`,
      );
      if ('cases' in configuredEdge && execution.kind !== 'action')
        throw new Error('Cases require action execution.');
      const branches =
        'cases' in configuredEdge
          ? [
              ...configuredEdge.cases.map((branch) => ({
                edge: branch,
                routeId: `${outcome}:case:${branch.id}`,
                test: branch.when,
              })),
              { edge: configuredEdge.otherwise, routeId: `${outcome}:otherwise`, test: null },
            ]
          : [{ edge: configuredEdge, routeId: outcome, test: null }];
      if (
        'cases' in configuredEdge &&
        new Set(configuredEdge.cases.map((branch) => branch.id)).size !==
          configuredEdge.cases.length
      )
        throw new Error(`Duplicate case IDs for '${outcome}'.`);
      for (const { edge, routeId, test } of branches) {
        if (test && execution.kind === 'action')
          validateRouteTest(test, execution.operation.outcomes[outcome]!);
        if ('node' in edge.target) {
          if (edge.pending_notifications)
            throw new Error(
              `${location}.workflow.nodes.${nodeId}.edges.${outcome}.pending_notifications is allowed only on a nonrecipient DONE edge.`,
            );
          edges.set(
            routeId,
            Object.freeze({
              outcome,
              routeId,
              test: test ? Object.freeze({ ...test }) : null,
              inputs: compileEdgeInputs(edge.inputs),
              targetStateId: nodeState(edge.target.node),
              targetNodeId: edge.target.node,
              prompt:
                edge.prompt === undefined
                  ? null
                  : compilePromptDeclaration(
                      edge.prompt,
                      `${location}.workflow.nodes.${nodeId}.edges.${outcome}.prompt`,
                    ),
              terminalBehavior: null,
              pendingNotifications: null,
            }),
          );
          continue;
        }
        if (edge.prompt !== undefined)
          throw new Error(
            `${location}.workflow.nodes.${nodeId}.edges.${outcome} cannot have a terminal transition prompt.`,
          );
        const requiredNames = new Set(requirements.map((item) => item.definition.name));
        const exportRecords = edge.target.export_records.map((raw) => {
          const name = parseRecordName(raw);
          const definition = requirements.find((item) => item.definition.name === name)?.definition;
          if (!requiredNames.has(name))
            throw new Error(
              `${location}.workflow.nodes.${nodeId}.edges.${outcome} exports '${name}' without a source-node requirement.`,
            );
          return definition!;
        });
        const promotion =
          edge.target.promote === 'current'
            ? Object.freeze({ kind: 'current' as const })
            : Object.freeze({
                kind: 'latest-node' as const,
                nodeId: edge.target.promote.latest_node,
              });
        edges.set(
          routeId,
          Object.freeze({
            outcome,
            routeId,
            test: test ? Object.freeze({ ...test }) : null,
            inputs: compileEdgeInputs(edge.inputs),
            targetStateId: terminalState(edge.target.terminal),
            targetNodeId: null,
            prompt: null,
            pendingNotifications: edge.pending_notifications
              ? Object.freeze({
                  targetStateId: nodeState(edge.pending_notifications.node),
                  targetNodeId: edge.pending_notifications.node,
                  prompt: compilePromptDeclaration(
                    edge.pending_notifications.prompt,
                    `${location}.workflow.nodes.${nodeId}.edges.${outcome}.pending_notifications.prompt`,
                  ),
                })
              : null,
            terminalBehavior: Object.freeze({
              promotion,
              exportRecords: Object.freeze(exportRecords),
            }),
          }),
        );
      }
    }
    if (edges.size === 0)
      throw new Error(`${location}.workflow.nodes.${nodeId}.edges must not be empty.`);
    const descendantContext = node.descendant_context
      ? Object.freeze({
          delivery:
            cardType === 'project' && agent?.projectDescendantDelivery === 'on_demand'
              ? ('on_demand' as const)
              : ('inventory' as const),
          records: Object.freeze(
            node.descendant_context.records.map((raw) => {
              const name = parseRecordName(raw);
              const record = records.get(name);
              if (!record)
                throw new Error(
                  `${location}.workflow.nodes.${nodeId}.descendant_context references unknown record '${name}'.`,
                );
              return record;
            }),
          ),
          requireUnchangedUntilAccept: node.descendant_context.require_unchanged_until_accept,
        })
      : null;
    const seenRecordViews = new Set<string>();
    const recordPrompts = Object.freeze(
      (node.record_prompts ?? []).map((input, index) => {
        const name = parseRecordName(input.record);
        if (!records.has(name))
          throw new Error(
            `${location}.workflow.nodes.${nodeId}.record_prompts references unknown record '${name}'.`,
          );
        const key = JSON.stringify([name, input.selection]);
        if (seenRecordViews.has(key))
          throw new Error(
            `${location}.workflow.nodes.${nodeId}.record_prompts duplicates record/view '${name}/${input.selection}'.`,
          );
        seenRecordViews.add(key);
        const declaration = compilePromptDeclaration(
          input.prompt,
          `${location}.workflow.nodes.${nodeId}.record_prompts.${index}.prompt`,
        );
        const host: PromptHost = { kind: 'record-context', cardType };
        const selected = selectPrompt('process', host, declaration.promptId, roots);
        const compiled = compilePromptTemplate({
          host,
          name: declaration.promptId,
          path: selected.path,
          text: selected.text,
          resolveFragment: (id) => {
            const fragment = selectPrompt('fragments', host, id, roots);
            return { path: fragment.path, text: fragment.text };
          },
        });
        return Object.freeze({
          record: name,
          continuingOwn: requirements.some(
            ({ definition, mode }) =>
              definition.name === name && !definition.bootstrap && mode === 'continue',
          ),
          selection: input.selection,
          presence: input.presence,
          prompt: declaration,
          artifact: Object.freeze({ source: selected.source, path: selected.path, compiled }),
        });
      }),
    );
    nodes.set(
      nodeId,
      Object.freeze({
        nodeId,
        execution,
        outputRecord: outputRecord ?? null,
        recordPrompts,
        requirements: Object.freeze(requirements),
        initializeRecords: Object.freeze(initializeRecords),
        descendantContext,
        edges: immutableMap(edges),
        childCreationTypes:
          agent &&
          agent.tools.some(
            (tool) =>
              tool.name === 'create_card' &&
              tool.resources.some(
                (resource) =>
                  resource.kind === 'card' &&
                  (resource.scopes.includes('self') || resource.scopes.includes('all')),
              ),
          )
            ? permittedChildTypes
            : immutableSet([]),
        childActivationTypes:
          agent && agent.tools.some((tool) => tool.name === 'activate_card')
            ? permittedChildTypes
            : immutableSet([]),
      }),
    );
  }
  if (nodes.size === 0) throw new Error(`${location}.workflow.nodes must not be empty.`);
  const entries = new Map<
    CardProcessEntry,
    Readonly<{ targetNodeId: string; prompt: CompiledPromptDeclaration | null }>
  >();
  for (const entry of ENTRY_PORTS) {
    const value = source.workflow.entries[entry];
    entries.set(
      entry,
      Object.freeze({
        targetNodeId: value.node,
        prompt:
          value.prompt === undefined
            ? null
            : compilePromptDeclaration(
                value.prompt,
                `${location}.workflow.entries.${entry}.prompt`,
              ),
      }),
    );
  }
  return Object.freeze({
    afterActivationCommit: source.workflow.after_activation_commit
      ? Object.freeze({
          statuses: Object.freeze([...source.workflow.after_activation_commit.statuses]),
          execution: compileActionExecution(
            source.workflow.after_activation_commit.execution,
            operations,
            'after_activation_commit',
          ),
        })
      : null,
    cardType,
    location,
    notificationRecipient,
    permittedChildTypes,
    records,
    bootstrapRecord,
    nodes: immutableMap(nodes),
    entries: immutableMap(entries),
  });
}
function validateCardTypeTopology(draft: CardTypeCompileDraft): void {
  if (
    ![...draft.nodes.values()].some(
      (node) =>
        node.execution.kind === 'agent' &&
        node.execution.agent.name === draft.notificationRecipient,
    )
  )
    throw new Error(
      `${draft.location}.workflow.notification_recipient '${draft.notificationRecipient}' is not used by any workflow node.`,
    );
  for (const [nodeId, node] of draft.nodes)
    for (const edge of node.edges.values()) {
      if (edge.targetNodeId !== null && !draft.nodes.has(edge.targetNodeId))
        throw new Error(
          `${draft.location}.workflow.nodes.${nodeId} targets missing node '${edge.targetNodeId}'.`,
        );
      if (edge.targetNodeId !== null) {
        const target = draft.nodes.get(edge.targetNodeId)!;
        if (edge.prompt && target.execution.kind === 'action')
          throw new Error('Agent prompt cannot target an action.');
        const fields =
          target.execution.kind === 'agent'
            ? target.execution.dataInputs
            : target.execution.operation.inputs;
        const outputs =
          node.execution.kind === 'action' ? node.execution.operation.outcomes[edge.outcome]! : {};
        validateIncomingInputs(fields, target.execution.inputs, edge.inputs, outputs);
      } else if (Object.keys(edge.inputs).length)
        throw new Error('Terminal routes cannot bind inputs.');
      if (edge.pendingNotifications && !draft.nodes.has(edge.pendingNotifications.targetNodeId))
        throw new Error(
          `${draft.location}.workflow.nodes.${nodeId}.edges.${edge.outcome}.pending_notifications targets missing node '${edge.pendingNotifications.targetNodeId}'.`,
        );
      const doneEdge = edge.targetStateId === terminalState('DONE');
      const sourceIsRecipient =
        node.execution.kind === 'agent' &&
        node.execution.agent.name === draft.notificationRecipient;
      if (edge.pendingNotifications && (!doneEdge || sourceIsRecipient))
        throw new Error(
          `${draft.location}.workflow.nodes.${nodeId}.edges.${edge.outcome}.pending_notifications is allowed only on a nonrecipient DONE edge.`,
        );
      if (doneEdge && !sourceIsRecipient && !edge.pendingNotifications)
        throw new Error(
          `${draft.location}.workflow.nodes.${nodeId}.edges.${edge.outcome} requires pending_notifications because its DONE source is not notification recipient '${draft.notificationRecipient}'.`,
        );
      if (edge.pendingNotifications) {
        const target = draft.nodes.get(edge.pendingNotifications.targetNodeId)!;
        if (
          target.execution.kind !== 'agent' ||
          target.execution.agent.name !== draft.notificationRecipient
        )
          throw new Error(
            `${draft.location}.workflow.nodes.${nodeId}.edges.${edge.outcome}.pending_notifications target must run notification recipient '${draft.notificationRecipient}'.`,
          );
        if (target.execution.kind === 'agent')
          validateIncomingInputs(target.execution.dataInputs, target.execution.inputs, {}, {});
      }
    }
  for (const [entry, route] of draft.entries)
    if (!draft.nodes.has(route.targetNodeId))
      throw new Error(
        `${draft.location}.workflow.entries.${entry} targets missing node '${route.targetNodeId}'.`,
      );
  const stopped = draft.entries.get('STOPPED')!;
  for (const route of draft.entries.values()) {
    const target = draft.nodes.get(route.targetNodeId)!;
    if (route.prompt && target.execution.kind === 'action')
      throw new Error('Entry prompt cannot target an action.');
    validateIncomingInputs(
      target.execution.kind === 'agent'
        ? target.execution.dataInputs
        : target.execution.operation.inputs,
      target.execution.inputs,
      {},
      {},
    );
  }
  const stoppedNode = draft.nodes.get(stopped.targetNodeId)!;
  if (
    stoppedNode.execution.kind !== 'agent' ||
    stoppedNode.execution.agent.name !== draft.notificationRecipient
  )
    throw new Error(
      `${draft.location}.workflow.entries.STOPPED must target a node run by notification recipient '${draft.notificationRecipient}'.`,
    );
  const reachable = new Set<string>();
  const visit = (id: string): void => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const edge of draft.nodes.get(id)!.edges.values())
      for (const target of [edge.targetNodeId, edge.pendingNotifications?.targetNodeId ?? null])
        if (target !== null) visit(target);
  };
  for (const route of draft.entries.values()) visit(route.targetNodeId);
  for (const id of draft.nodes.keys())
    if (!reachable.has(id))
      throw new Error(`${draft.location}.workflow.nodes.${id} is unreachable from every entry.`);
  const terminalReachable = new Set<string>();
  for (const [id, node] of draft.nodes)
    if ([...node.edges.values()].some((edge) => edge.terminalBehavior !== null))
      terminalReachable.add(id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, node] of draft.nodes)
      if (
        !terminalReachable.has(id) &&
        [...node.edges.values()].some((edge) =>
          [edge.targetNodeId, edge.pendingNotifications?.targetNodeId ?? null].some(
            (target) => target !== null && terminalReachable.has(target),
          ),
        )
      ) {
        terminalReachable.add(id);
        changed = true;
      }
  }
  for (const id of draft.nodes.keys())
    if (!terminalReachable.has(id))
      throw new Error(`${draft.location}.workflow.nodes.${id} has no path to a terminal.`);
  const pathExists = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return [...draft.nodes.get(from)!.edges.values()].some((edge) =>
      [edge.targetNodeId, edge.pendingNotifications?.targetNodeId ?? null].some(
        (target) => target !== null && pathExists(target, to, seen),
      ),
    );
  };
  for (const [sourceId, node] of draft.nodes)
    for (const edge of node.edges.values()) {
      const promotion = edge.terminalBehavior?.promotion;
      if (promotion?.kind === 'latest-node') {
        if (!draft.nodes.has(promotion.nodeId))
          throw new Error(
            `${draft.location}.workflow.nodes.${sourceId}.edges.${edge.outcome} promotes missing node '${promotion.nodeId}'.`,
          );
        if (promotion.nodeId === sourceId)
          throw new Error(
            `${draft.location}.workflow.nodes.${sourceId}.edges.${edge.outcome} latest_node must name a different node; use 'current' for this visit.`,
          );
        if (!pathExists(promotion.nodeId, sourceId))
          throw new Error(
            `${draft.location}.workflow.nodes.${sourceId}.edges.${edge.outcome} has no path from promoted node '${promotion.nodeId}' to its terminal source.`,
          );
      }
    }
}
function compiledProcessTransition(
  targetStateId: string,
  semantic: ProcessTransitionSemantic,
  reenter = false,
): CompiledProcessTransition {
  return Object.freeze({ targetStateId, reenter, semantic });
}
function buildCardTypeStateTable(
  draft: CardTypeCompileDraft,
  roots: PromptRoots,
  correction: CompiledAgentExecution | null,
): CompiledCardTypeWorkflow {
  const stateEntries: Array<readonly [string, CompiledProcessState]> = [];
  const readyOn = new Map<string, CompiledProcessTransition>();
  if (correction)
    readyOn.set(
      'native:correction',
      compiledProcessTransition(nodeState(GIT_CORRECTION_NODE_ID), {
        kind: 'native-correction-entry',
      }),
    );
  for (const entry of ENTRY_PORTS)
    readyOn.set(
      `activate:${entry}`,
      compiledProcessTransition(entryState(entry), Object.freeze({ kind: 'activation' })),
    );
  stateEntries.push([
    'lifecycle:ready',
    Object.freeze({ kind: 'ready', on: immutableMap(readyOn), isTerminal: false, isParked: true }),
  ]);
  for (const entry of ENTRY_PORTS) {
    const route = draft.entries.get(entry)!;
    stateEntries.push([
      entryState(entry),
      Object.freeze({
        kind: 'entry',
        entry,
        on: immutableMap([
          [
            'entry:route',
            compiledProcessTransition(
              nodeState(route.targetNodeId),
              Object.freeze({ kind: 'entry-route', prompt: route.prompt }),
            ),
          ],
        ]),
        isTerminal: false,
        isParked: false,
      }),
    ]);
  }
  for (const [nodeId, node] of draft.nodes) {
    const stateId = nodeState(nodeId);
    const on = new Map<string, CompiledProcessTransition>();
    if (correction)
      on.set(
        'native:correction',
        compiledProcessTransition(nodeState(GIT_CORRECTION_NODE_ID), {
          kind: 'native-correction-entry',
        }),
      );
    const recovery = draft.entries.get('STOPPED')!;
    if (!recovery.prompt)
      throw new Error(
        `${draft.location}.workflow.entries.STOPPED requires a recovery prompt for notification interruption.`,
      );
    on.set(
      'notification:interrupt',
      compiledProcessTransition(
        nodeState(recovery.targetNodeId),
        Object.freeze({ kind: 'notification-interrupt', prompt: recovery.prompt }),
        recovery.targetNodeId === nodeId,
      ),
    );
    for (const edge of node.edges.values()) {
      on.set(
        `result:${edge.routeId}`,
        compiledProcessTransition(
          edge.targetStateId,
          Object.freeze({
            kind: 'configured-outcome',
            outcome: edge.outcome,
            routeId: edge.routeId,
            test: edge.test,
            inputs: edge.inputs,
            prompt: edge.prompt,
            terminalBehavior: edge.terminalBehavior,
          }),
          edge.targetStateId === stateId,
        ),
      );
      if (edge.pendingNotifications)
        on.set(
          `result:${edge.routeId}:pending-notifications`,
          compiledProcessTransition(
            edge.pendingNotifications.targetStateId,
            Object.freeze({
              kind: 'configured-pending-notifications',
              outcome: edge.outcome,
              routeId: `${edge.routeId}:pending-notifications`,
              prompt: edge.pendingNotifications.prompt,
            }),
            edge.pendingNotifications.targetStateId === stateId,
          ),
        );
    }
    on.set(
      'execution:failed',
      compiledProcessTransition(
        terminalState('FAILED'),
        Object.freeze({ kind: 'runtime-terminal', cause: 'failed' }),
      ),
    );
    on.set(
      'execution:blocked',
      compiledProcessTransition(
        terminalState('BLOCKED'),
        Object.freeze({ kind: 'runtime-terminal', cause: 'blocked' }),
      ),
    );
    stateEntries.push([
      stateId,
      Object.freeze({
        kind: 'node',
        purpose: 'product',
        nodeId,
        execution: node.execution,
        recordPrompts: node.recordPrompts,
        requirements: node.requirements,
        initializeRecords: node.initializeRecords,
        outputRecord: node.outputRecord,
        descendantContext: node.descendantContext,
        childCreationTypes: node.childCreationTypes,
        childActivationTypes: node.childActivationTypes,
        readableRecords: draft.records,
        on: immutableMap(on),
        isTerminal: false,
        isParked: false,
      }),
    ]);
  }
  if (correction) {
    const on = new Map<string, CompiledProcessTransition>();
    on.set(
      'native:correction',
      compiledProcessTransition(
        nodeState(GIT_CORRECTION_NODE_ID),
        { kind: 'native-correction-entry' },
        true,
      ),
    );
    // Only native verification may choose the call-local saved entry.
    // source_ready is never a product DONE edge.
    for (const entry of ENTRY_PORTS)
      on.set(
        `native:verified:${entry}`,
        compiledProcessTransition(nodeState(draft.entries.get(entry)!.targetNodeId), {
          kind: 'native-correction-return',
          entry,
        }),
      );
    for (const outcome of ['blocked', 'failed'] as const) {
      on.set(
        `result:${outcome}`,
        compiledProcessTransition(terminalState(outcome === 'blocked' ? 'BLOCKED' : 'FAILED'), {
          kind: 'native-correction-outcome',
          outcome,
        }),
      );
      on.set(
        `execution:${outcome}`,
        compiledProcessTransition(terminalState(outcome === 'blocked' ? 'BLOCKED' : 'FAILED'), {
          kind: 'runtime-terminal',
          cause: outcome,
        }),
      );
    }
    stateEntries.push([
      nodeState(GIT_CORRECTION_NODE_ID),
      Object.freeze({
        kind: 'node',
        purpose: 'git-correction',
        nodeId: GIT_CORRECTION_NODE_ID,
        execution: correction,
        recordPrompts: Object.freeze([]),
        requirements: Object.freeze([]),
        initializeRecords: Object.freeze([]),
        outputRecord: null,
        descendantContext: null,
        childCreationTypes: immutableSet<CardTypeName>([]),
        childActivationTypes: immutableSet<CardTypeName>([]),
        readableRecords: draft.records,
        on: immutableMap(on),
        isTerminal: false,
        isParked: false,
      }),
    ]);
  }
  for (const terminal of TERMINAL_PORTS)
    stateEntries.push([
      terminalState(terminal),
      Object.freeze({
        kind: 'terminal',
        terminal,
        on: immutableMap<string, CompiledProcessTransition>([]),
        isTerminal: true,
        isParked: false,
      }),
    ]);
  const states = immutableMap(stateEntries);
  validateCompiledActorTable('lifecycle:ready', states);
  const ids = new Set<ProcessPromptId>();
  const names: AgentName[] = [];
  for (const state of states.values()) {
    if (state.kind === 'node' && state.execution.kind === 'agent') {
      names.push(state.execution.agent.name);
      ids.add(state.execution.prompt.promptId);
      ids.add(state.execution.correctionPrompt.promptId);
    }
    for (const route of state.on.values())
      if (
        (route.semantic.kind === 'entry-route' ||
          route.semantic.kind === 'configured-outcome' ||
          route.semantic.kind === 'configured-pending-notifications' ||
          route.semantic.kind === 'notification-interrupt') &&
        route.semantic.prompt !== null
      )
        ids.add(route.semantic.prompt.promptId);
  }
  const processPrompts = immutableMap(
    [...ids].map((id) => [id, selectProcessPrompt(draft.cardType, id, roots)] as const),
  );
  return Object.freeze({
    afterActivationCommit: draft.afterActivationCommit,
    cardType: draft.cardType,
    cardSessionAgentNames: immutableSet(names),
    notificationRecipient: draft.notificationRecipient,
    planningNotificationTarget: [...states.values()].some(
      (state) =>
        state.kind === 'node' &&
        state.execution.kind === 'agent' &&
        state.execution.agent.name === draft.notificationRecipient &&
        state.childCreationTypes.size > 0 &&
        state.childActivationTypes.size > 0,
    ),
    permittedChildTypes: draft.permittedChildTypes,
    records: draft.records,
    bootstrapRecord: draft.bootstrapRecord,
    initialStateId: 'lifecycle:ready',
    states,
    processPrompts,
  });
}
function validateDescendantContextClosure(
  drafts: ReadonlyMap<CardTypeName, CardTypeCompileDraft>,
): void {
  for (const [cardType, draft] of drafts) {
    const reachable = new Set<CardTypeName>();
    const visit = (type: CardTypeName): void => {
      const current = drafts.get(type);
      if (!current) throw new Error(`No compile draft exists for configured card type '${type}'.`);
      for (const child of current.permittedChildTypes) {
        if (reachable.has(child)) continue;
        reachable.add(child);
        visit(child);
      }
    };
    visit(cardType);
    for (const node of draft.nodes.values())
      for (const definition of node.descendantContext?.records ?? []) {
        for (const descendantType of reachable) {
          const descendant = drafts.get(descendantType);
          if (!descendant)
            throw new Error(
              `No compile draft exists for configured card type '${descendantType}'.`,
            );
          if (!descendant.records.has(definition.name))
            throw new Error(
              `${draft.location}.workflow.nodes.${node.nodeId}.descendant_context record '${definition.name}' is not declared by reachable descendant type '${descendantType}'.`,
            );
        }
      }
  }
}

type EnabledGitWorkflowInput = Extract<GitWorkflowInput, { enabled: true }>;
export type GitWorkflowPolicy = Readonly<
  Omit<
    EnabledGitWorkflowInput,
    'source_roots' | 'excluded_paths' | 'preservation' | 'correction' | 'review_bindings'
  > & {
    source_roots: readonly string[];
    excluded_paths: readonly string[];
    preservation: Readonly<EnabledGitWorkflowInput['preservation']>;
    correction: Readonly<{
      agent: AgentName;
      prompt: Readonly<StaticPromptDeclaration>;
      correction_prompt: Readonly<DurablePromptDeclaration>;
    }>;
    review_bindings: Readonly<
      Record<string, Readonly<{ node: string; approved_outcome: string }> | null>
    >;
  }
>;

/** Compile declarations only; this neither observes nor commissions a repository. */
export function compileGitWorkflowPolicy(config: SaivageConfig): GitWorkflowPolicy | null {
  if (config.git_workflow === undefined) return null;
  const policy = gitWorkflowSchema.parse(config.git_workflow);
  if (!policy.enabled) return null;
  const reservedNode = 'git-rebase-correction';
  const agents = compileAgents(config);
  const correction = agents.get(policy.correction.agent);
  if (
    !correction ||
    correction.session !== 'card' ||
    correction.tools.some((tool) => tool.name === 'activate_card' || tool.name === 'create_card')
  )
    throw new Error(
      'git_workflow.correction.agent must be a declared card Executor without child authority.',
    );
  if (
    !correction.tools.some((tool) => tool.name === 'run_command') ||
    !correction.tools.some((tool) => tool.name === 'write') ||
    !agentCanWriteRecord(correction, parseRecordName('git-correction.md'))
  )
    throw new Error(
      'git_workflow.correction.agent requires run_command, write and git-correction.md permission.',
    );
  for (const name of new Set([config.analyst_agent, config.oversight.agent])) {
    const agent = agents.get(name);
    if (!agent || agent.session !== 'global')
      throw new Error(`Git workflow global participant '${name}' must be a declared global agent.`);
    new BoundAgentToolSet(agent.tools).assertNativeGitGlobalEligibility();
    if (agent.qualityTools)
      throw new Error(
        `Git workflow global participant '${name}' selects an unsupported source writer.`,
      );
  }
  if (Object.values(config.mcpServers ?? {}).some((server) => !server.disabled))
    throw new Error(
      'Git workflow cannot select an enabled MCP server with unknown writer footprint.',
    );
  if (!policy.excluded_paths.includes('.saivage') || !policy.excluded_paths.includes('.git'))
    throw new Error('git_workflow.excluded_paths must exclude .saivage and .git.');
  for (const root of policy.source_roots)
    if (
      policy.excluded_paths.some(
        (excluded) => excluded === '.' || root === excluded || root.startsWith(`${excluded}/`),
      )
    )
      throw new Error(`Git source root '${root}' is excluded.`);
  const types = Object.keys(config.card_types);
  if (
    Object.keys(policy.review_bindings).length !== types.length ||
    types.some((type) => !Object.hasOwn(policy.review_bindings, type))
  )
    throw new Error(
      'git_workflow.review_bindings must explicitly select a binding or null for every card type.',
    );
  for (const [type, definition] of Object.entries(config.card_types)) {
    const workflow = definition.workflow;
    if (workflow.after_activation_commit)
      throw new Error(`Git workflow '${type}' cannot select after_activation_commit hooks.`);
    if (Object.hasOwn(workflow.nodes, reservedNode))
      throw new Error(`Git workflow '${type}' authors the reserved correction node.`);
    for (const entry of Object.values(workflow.entries))
      if (entry.node === reservedNode)
        throw new Error('Authored Git correction entry is forbidden.');
    for (const node of Object.values(workflow.nodes)) {
      for (const edge of Object.values(node.edges)) {
        const routes = 'cases' in edge ? [...edge.cases, edge.otherwise] : [edge];
        for (const route of routes) {
          const target = route.target;
          if (
            ('node' in target && target.node === reservedNode) ||
            ('terminal' in target &&
              typeof target.promote !== 'string' &&
              target.promote.latest_node === reservedNode) ||
            route.pending_notifications?.node === reservedNode
          )
            throw new Error('Authored Git correction edge or promotion is forbidden.');
        }
      }
    }
    const diagnostic = definition.records['git-correction.md'];
    if (!diagnostic || diagnostic.bootstrap)
      throw new Error(
        `Git workflow '${type}' requires a nonbootstrap git-correction.md declaration.`,
      );
    const review = policy.review_bindings[type];
    if (review === null) {
      if (Object.values(workflow.nodes).some((node) => node.descendant_context))
        throw new Error(`Git workflow '${type}' has review context but no review binding.`);
      continue;
    }
    const node = workflow.nodes[review!.node];
    const edge = node?.edges[review!.approved_outcome];
    if (
      review!.node === reservedNode ||
      !node ||
      node.execution.kind !== 'agent' ||
      !node.descendant_context?.require_unchanged_until_accept ||
      !edge ||
      'cases' in edge
    )
      throw new Error(
        `Git workflow '${type}' has an invalid review node/approved outcome binding.`,
      );
    if (
      'terminal' in edge.target
        ? edge.target.terminal !== 'DONE'
        : type !== 'project' || edge.target.node !== 'assess-completion'
    )
      throw new Error(
        `Git workflow '${type}' approved review must route to DONE or root completion assessment.`,
      );
    const reviewer = agents.get(node.execution.agent);
    if (
      !reviewer ||
      reviewer.session !== 'card' ||
      reviewer.name === correction.name ||
      reviewer.tools.some((tool) => tool.name === 'checkpoint_source')
    )
      throw new Error(
        `Git workflow '${type}' must select an independent card Reviewer without checkpoint authority.`,
      );
  }
  return Object.freeze({
    ...policy,
    source_roots: Object.freeze([...policy.source_roots]),
    excluded_paths: Object.freeze([...policy.excluded_paths]),
    preservation: Object.freeze({ ...policy.preservation }),
    correction: Object.freeze({
      ...policy.correction,
      prompt: Object.freeze({ ...policy.correction.prompt }),
      correction_prompt: Object.freeze({ ...policy.correction.correction_prompt }),
    }),
    review_bindings: Object.freeze(
      Object.fromEntries(
        Object.entries(policy.review_bindings).map(([type, binding]) => [
          type,
          binding === null ? null : Object.freeze({ ...binding }),
        ]),
      ),
    ),
  });
}

export function compileProjectWorkflows(
  config: SaivageConfig,
  options: WorkflowCompileOptions = {},
): CompiledProjectWorkflows {
  return compileProjectWorkflowDeclarations(config, options);
}

/** Structural compilation for inspection/qualification, without runtime admission. */
export function compileProjectWorkflowDeclarations(
  config: SaivageConfig,
  options: WorkflowCompileOptions = {},
): CompiledProjectWorkflows {
  const gitPolicy = compileGitWorkflowPolicy(config);
  if (
    !gitPolicy &&
    Object.values(config.agents).some((agent) =>
      agent.capabilities.grants.some((grant) => grant.tools.includes('checkpoint_source')),
    )
  )
    throw new Error('checkpoint_source requires an enabled native Git policy.');
  const roots = promptRoots(options, gitPolicy !== null);
  const operations = compileOperations(
    [shellRunOperation],
    [qualityOperationPlugin, ...(options.operationPlugins ?? [])],
  );
  const knownModels = new Set<string>();
  for (const routeName of Object.keys(config.models.routes))
    for (const model of resolveRoute(config, routeName)) knownModels.add(model);
  for (const group of config.models.equivalents) for (const model of group) knownModels.add(model);
  for (const [source, targets] of Object.entries(config.models.failover)) {
    if (!knownModels.has(source))
      throw new Error(`models.failover references unknown source model '${source}'.`);
    if (new Set(targets).size !== targets.length)
      throw new Error(`models.failover.${source} contains a duplicate model.`);
    for (const target of targets)
      if (!knownModels.has(target))
        throw new Error(`models.failover.${source} references unknown model '${target}'.`);
  }
  const agents = compileAgents(config);
  const analyst = agents.get(config.analyst_agent);
  if (!analyst)
    throw new Error(`analyst_agent references missing agent '${config.analyst_agent}'.`);
  if (analyst.session !== 'global') throw new Error('analyst_agent must use global session scope.');
  const oversight = agents.get(config.oversight.agent);
  if (!oversight)
    throw new Error(`oversight.agent references missing agent '${config.oversight.agent}'.`);
  if (oversight.name === analyst.name)
    throw new Error('oversight.agent must differ from analyst_agent.');
  if (oversight.session !== 'global')
    throw new Error('oversight.agent must use global session scope.');
  if (oversight.skills) throw new Error('oversight.agent must have skills: false.');
  const oversightAllowed = new Set<string>(OVERSIGHT_ALLOWED_TOOL_NAMES);
  for (const tool of oversight.tools)
    if (!oversightAllowed.has(tool.name))
      throw new Error(`oversight.agent tool '${tool.name}' is forbidden.`);
  const analystPrompt = selectAgentPrompt({ kind: 'global-agent' }, analyst, roots);
  const oversightPrompt = selectAgentPrompt({ kind: 'global-agent' }, oversight, roots);
  const selectedGlobalParticipants = immutableMap([
    [analyst.name, Object.freeze({ agent: analyst, prompt: analystPrompt })],
    [oversight.name, Object.freeze({ agent: oversight, prompt: oversightPrompt })],
  ] as const);
  const sourceEntries = Object.entries(config.card_types).map(
    ([rawCardType, source]) => [parseCardTypeName(rawCardType), source] as const,
  );
  const cardTypeVocabulary = Object.freeze(sourceEntries.map(([cardType]) => cardType));
  if (!cardTypeVocabulary.includes('project'))
    throw new Error("card_types must contain the reserved 'project' entry.");
  const configuredCardTypes = immutableSet(cardTypeVocabulary);
  const drafts = immutableMap(
    sourceEntries.map(
      ([type, source]) =>
        [
          type,
          compileCardTypeInputs(type, source, agents, roots, configuredCardTypes, operations),
        ] as const,
    ),
  );
  for (const draft of drafts.values()) validateCardTypeTopology(draft);
  validateDescendantContextClosure(drafts);
  const cardTypes = immutableMap(
    [...drafts].map(([type, draft]) => {
      const agent = gitPolicy ? agents.get(gitPolicy.correction.agent)! : null;
      const correction: CompiledAgentExecution | null =
        agent && gitPolicy
          ? Object.freeze({
              kind: 'agent',
              agent,
              selectedAgentPrompt: selectAgentPrompt(
                { kind: 'workflow-agent', cardType: type },
                agent,
                roots,
              ),
              prompt: compilePromptDeclaration(
                gitPolicy.correction.prompt,
                'git_workflow.correction.prompt',
              ),
              correctionPrompt: compilePromptDeclaration(
                gitPolicy.correction.correction_prompt,
                'git_workflow.correction.correction_prompt',
              ),
              dataInputs: compileDataFields({}),
              inputs: compileInputBindings({}),
            })
          : null;
      return [type, buildCardTypeStateTable(draft, roots, correction)] as const;
    }),
  );
  return Object.freeze({
    gitPolicy,
    operations,
    analyst,
    analystPrompt,
    oversight,
    oversightPrompt,
    selectedGlobalParticipants,
    agents,
    cardTypes,
    cardTypeVocabulary,
  });
}
export function bindRuntimeWorkflows(
  structural: CompiledProjectWorkflows,
  router: WorkflowModelRouting,
  registry: WorkflowProviderCapabilities,
  contextUtilizationFraction: number,
  options: { internalAnalystEnabled: boolean },
): CompiledRuntimeWorkflows {
  const participants = new Map<
    AgentName,
    Readonly<{
      agent: CompiledAgentContract;
      toolSet: BoundAgentToolSet;
      request: CapabilityRequest;
    }>
  >();
  for (const { agent } of structural.selectedGlobalParticipants.values()) {
    if (agent.name === structural.analyst.name && !options.internalAnalystEnabled) continue;
    const toolSet = new BoundAgentToolSet(agent.tools);
    if (structural.gitPolicy) toolSet.assertNativeGitGlobalEligibility();
    participants.set(
      agent.name,
      Object.freeze({
        agent,
        toolSet,
        request: Object.freeze(capabilityRequestForTools(toolSet.names)),
      }),
    );
  }
  for (const workflow of structural.cardTypes.values()) {
    for (const state of workflow.states.values()) {
      if (state.kind !== 'node' || state.execution.kind !== 'agent') continue;
      const effectiveReferences = effectiveCardNodeToolReferences(
        state.execution.agent.tools,
        state.childCreationTypes,
      );
      const toolSet = new BoundAgentToolSet(state.execution.agent.tools);
      const request = Object.freeze(
        capabilityRequestForTools([...effectiveReferences, TERMINAL_RESULT_TOOL_NAME]),
      );
      const existing = participants.get(state.execution.agent.name);
      if (existing && JSON.stringify(existing.request) !== JSON.stringify(request))
        throw new Error(
          `Agent '${state.execution.agent.name}' has inconsistent node capability requests.`,
        );
      participants.set(
        state.execution.agent.name,
        Object.freeze({ agent: state.execution.agent, toolSet, request }),
      );
    }
  }
  const bindings: Array<readonly [AgentName, BoundAgentContract]> = [];
  for (const [name, participant] of participants) {
    const candidates = router.resolveModels(
      participant.agent.model.orderedModelIds,
      participant.request,
    );
    if (candidates.length === 0)
      throw new Error(
        `Agent '${name}' model route '${participant.agent.modelRoute}' has no capability-compatible configured provider candidate.`,
      );
    const capacities = candidates.flatMap((candidate, index) => {
      const capabilities = registry.getEffectiveCapabilities(candidate);
      if (
        participant.agent.model.reasoningEffort !== undefined &&
        capabilities.transportProtocol !== 'openai-responses'
      )
        throw new Error(
          `Agent '${name}' model route '${participant.agent.modelRoute}' reasoning_effort requires openai-responses; candidate chain index ${index} uses ${capabilities.transportProtocol}.`,
        );
      if (
        !Number.isInteger(capabilities.contextWindowTokens) ||
        capabilities.contextWindowTokens! <= 0 ||
        !Number.isInteger(capabilities.maxOutputTokens) ||
        capabilities.maxOutputTokens! <= 0 ||
        participant.agent.model.maxTokens > capabilities.maxOutputTokens!
      )
        return [];
      const capacity = usableInputTokens(
        capabilities.contextWindowTokens!,
        participant.agent.model.maxTokens,
        contextUtilizationFraction,
      );
      return capacity > 0 ? [capacity] : [];
    });
    if (capacities.length === 0)
      throw new Error(
        `Agent '${name}' model route '${participant.agent.modelRoute}' has no configured candidate with positive usable input capacity for max_tokens ${participant.agent.model.maxTokens} at context_utilization_fraction ${contextUtilizationFraction}.`,
      );
    bindings.push([
      name,
      Object.freeze({
        contract: participant.agent,
        candidateChain: Object.freeze([...candidates]),
        routeUsableInputTokens: Math.max(...capacities),
        toolSet: participant.toolSet,
        capabilityRequest: participant.request,
      }),
    ]);
  }
  return Object.freeze({
    ...structural,
    runtimeBound: true as const,
    internalAnalystEnabled: options.internalAnalystEnabled,
    agentBindings: immutableMap(bindings),
  });
}
export function runtimeAgentBinding(
  workflows: CompiledRuntimeWorkflows,
  agentName: AgentName,
): BoundAgentContract {
  const binding = workflows.agentBindings.get(agentName);
  if (!binding)
    throw new Error(`Compiled startup artifact is missing binding for agent '${agentName}'.`);
  return binding;
}
export function processNodeOutcomes(
  process: CompiledCardTypeWorkflow,
  stateId: string,
): readonly string[] {
  const node = process.states.get(stateId);
  if (!node || node.kind !== 'node')
    throw new Error(`Workflow '${process.cardType}' has no node state '${stateId}'.`);
  if (node.purpose === 'git-correction')
    return Object.freeze(['source_ready', 'blocked', 'failed']);
  return Object.freeze([
    ...new Set(
      [...node.on.values()].flatMap((route) =>
        route.semantic.kind === 'configured-outcome' ? [route.semantic.outcome] : [],
      ),
    ),
  ]);
}
export function nodeResultSchema(process: CompiledCardTypeWorkflow, stateId: string) {
  const node = process.states.get(stateId);
  if (!node || node.kind !== 'node')
    throw new Error(`Workflow '${process.cardType}' has no node '${stateId}'.`);
  requireAgentExecution(node);
  return z
    .object({
      outcome: z.enum(processNodeOutcomes(process, stateId) as [string, ...string[]]),
      summary: z
        .string()
        .trim()
        .min(
          1,
          'Provide a summary that is not empty after trimming leading and trailing whitespace.',
        )
        .superRefine((summary, ctx) => {
          if (summary.length <= EMIT_RESULT_SUMMARY_MAX_CHARS) return;
          ctx.addIssue({
            code: z.ZodIssueCode.too_big,
            maximum: EMIT_RESULT_SUMMARY_MAX_CHARS,
            origin: 'string',
            inclusive: true,
            exact: false,
            message: `Shorten the summary. ${EMIT_RESULT_SUMMARY_DESCRIPTION}`,
          });
        })
        .describe(EMIT_RESULT_SUMMARY_DESCRIPTION),
    })
    .strict();
}
export function nodeResultToolDefinition(
  process: CompiledCardTypeWorkflow,
  stateId: string,
): LlmToolDefinition {
  return {
    type: 'function',
    function: {
      name: TERMINAL_RESULT_TOOL_NAME,
      description:
        process.states.get(stateId)?.kind === 'node' &&
        (process.states.get(stateId) as CompiledNodeContract).purpose === 'git-correction'
          ? 'Call emit_result as the only tool call in this response to report source correction readiness or inability to continue. Readiness requires native verification and is not product acceptance.'
          : 'Emit the configured process-node result as the final action of this turn. Make emit_result the only tool call in this response.',
      parameters: zodToJsonSchemaMini(nodeResultSchema(process, stateId)) as Record<
        string,
        unknown
      >,
    },
  };
}
export function describeNodeResultContract(
  process: CompiledCardTypeWorkflow,
  stateId: string,
): string {
  const node = process.states.get(stateId);
  if (!node || node.kind !== 'node')
    throw new Error(`Workflow '${process.cardType}' has no node state '${stateId}'.`);
  if (node.purpose === 'git-correction')
    return `Call emit_result with exactly outcome (source_ready | blocked | failed) and summary. ${EMIT_RESULT_SUMMARY_DESCRIPTION} source_ready requests native verification of the completed correction before ordinary work resumes; it does not approve or complete the product. Preserve the full original work and useful later corrections, not just the partial snapshot. Use blocked or failed when correction cannot be completed, with the actual reason. git-correction.md is optional diagnostic text, not a mandatory output gate or native effect ledger.`;
  const requirements =
    node.requirements.length === 0
      ? ''
      : ` Required record gates: ${node.requirements.map(({ definition, mode, gate }) => `${definition.name} (${mode} + ${gate})`).join(', ')}.`;
  return `Call emit_result with exactly two fields: outcome (one of: ${processNodeOutcomes(process, stateId).join(' | ')}) and summary. ${EMIT_RESULT_SUMMARY_DESCRIPTION}${requirements} Record templates create current-only baseline v0, not authored or accepted work. Use authorized write/edit on the current record URL to author its draft for the next document version; framework acceptance closes eligible drafts. An untouched draft0 or empty draft cannot satisfy record gates, and updated gates require a mutation after node preparation. Document versions and head mutation revisions are distinct. A nonempty edit establishes neither adequacy nor truth: assess the actual work against the brief and evidence. Existing records are not reinitialized on entry; separately configured clean may discard an open draft and start an empty cycle with accepted backing preserved.`;
}
