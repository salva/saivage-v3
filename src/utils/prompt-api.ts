import {
  parseShowOnce,
  type AgentName,
  type CardTypeName,
  type RenderedText,
} from '../schemas/index.js';

export type PromptHost =
  | Readonly<{ kind: 'global-agent' }>
  | Readonly<{ kind: 'workflow-agent'; cardType: CardTypeName }>
  | Readonly<{ kind: 'process'; cardType: CardTypeName }>
  | Readonly<{ kind: 'record-initializer'; cardType: CardTypeName }>
  | Readonly<{ kind: 'record-context'; cardType: CardTypeName }>;
export type AgentPromptHost = Extract<PromptHost, { kind: 'global-agent' | 'workflow-agent' }>;
export type ProcessPromptHost = Extract<PromptHost, { kind: 'process' }>;
interface PromptTemplateVariables {
  readonly [key: string]: string;
}
export interface PromptTemplateRegistry {
  render(
    host: AgentPromptHost,
    agentName: AgentName,
    variables: PromptTemplateVariables,
  ): RenderedText;
}
type CompiledPromptToken = Readonly<
  { kind: 'literal'; text: string } | { kind: 'placeholder'; key: string }
>;
type TokenInterval = Readonly<{ start: number; end: number }>;
export type CompiledPromptTemplate = Readonly<{
  tokens: readonly CompiledPromptToken[];
  markedTokens?: readonly TokenInterval[];
}>;
type ResolvedPromptFragment = Readonly<{ path: string; text: string }>;
type PromptFragmentResolver = (id: string) => ResolvedPromptFragment;

const PLACEHOLDERS: Readonly<Record<PromptHost['kind'], ReadonlySet<string>>> = Object.freeze({
  'global-agent': new Set(['vocabularySnippet']),
  'workflow-agent': new Set(['contractDescription']),
  process: new Set(['cardType']),
  'record-initializer': new Set(['cardType', 'cardId', 'cardTitle', 'nodeId', 'recordName']),
  'record-context': new Set(['cardType', 'recordSelection', 'recordContent', 'recordDataOrWrite']),
});
const FRAGMENT_IDENTIFIER = /^[a-z][a-z0-9-]{0,63}$/u;
const hostContext = (host: PromptHost): string =>
  host.kind === 'global-agent' ? host.kind : `${host.kind}:${host.cardType}`;

class PromptTemplateRenderError extends Error {
  constructor(
    readonly host: PromptHost,
    readonly templateName: string,
    readonly token: string,
    readonly reason: string,
  ) {
    super(`Prompt template error for ${hostContext(host)}/${templateName}: ${reason}: ${token}`);
    this.name = 'PromptTemplateRenderError';
  }
}

type ParsedToken = CompiledPromptToken | Readonly<{ kind: 'fragment'; id: string }>;
const malformedToken = (template: string, start: number): string =>
  template.slice(start, Math.min(template.length, start + 32));
const identifierStart = (char: string | undefined): boolean =>
  char !== undefined && /[A-Za-z_]/u.test(char);
const identifierPart = (char: string | undefined): boolean =>
  char !== undefined && /[A-Za-z0-9_]/u.test(char);

function fail(host: PromptHost, name: string, token: string, reason: string): never {
  throw new PromptTemplateRenderError(host, name, token, reason);
}

function parse(host: PromptHost, name: string, template: string): readonly ParsedToken[] {
  const tokens: ParsedToken[] = [];
  let literal = '';
  let index = 0;
  const flush = () => {
    if (literal) {
      tokens.push(Object.freeze({ kind: 'literal', text: literal }));
      literal = '';
    }
  };
  while (index < template.length) {
    if (template[index] === '{' && template[index + 1] === '{') {
      let cursor = index + 2;
      while (template[cursor] === ' ' || template[cursor] === '\t') cursor++;
      const fragment = template[cursor] === '>';
      if (fragment) {
        cursor++;
        while (template[cursor] === ' ' || template[cursor] === '\t') cursor++;
      }
      const start = cursor;
      if (fragment) {
        while (
          template[cursor] !== ' ' &&
          template[cursor] !== '\t' &&
          template[cursor] !== '}' &&
          template[cursor] !== undefined
        )
          cursor++;
      } else {
        if (!identifierStart(template[cursor]))
          fail(host, name, malformedToken(template, index), 'invalid placeholder identifier');
        cursor++;
        while (identifierPart(template[cursor])) cursor++;
      }
      const id = template.slice(start, cursor);
      if (fragment && !FRAGMENT_IDENTIFIER.test(id))
        fail(host, name, malformedToken(template, index), 'invalid fragment identifier');
      if (
        !fragment &&
        template[cursor] !== ' ' &&
        template[cursor] !== '\t' &&
        template[cursor] !== '}' &&
        template[cursor] !== undefined
      )
        fail(host, name, malformedToken(template, index), 'invalid placeholder identifier');
      while (template[cursor] === ' ' || template[cursor] === '\t') cursor++;
      if (template[cursor] !== '}' || template[cursor + 1] !== '}') {
        const reason =
          template[cursor] === '{' && template[cursor + 1] === '{'
            ? 'nested placeholder open before close'
            : 'unclosed placeholder';
        fail(host, name, malformedToken(template, index), reason);
      }
      flush();
      tokens.push(
        Object.freeze(fragment ? { kind: 'fragment', id } : { kind: 'placeholder', key: id }),
      );
      index = cursor + 2;
      continue;
    }
    if (template[index] === '}' && template[index + 1] === '}')
      fail(host, name, '}}', "stray '}}'");
    literal += template[index++];
  }
  flush();
  return Object.freeze(tokens);
}

export function compilePromptTemplate(
  options: Readonly<{
    host: PromptHost;
    name: string;
    path: string;
    text: string;
    resolveFragment: PromptFragmentResolver;
  }>,
): CompiledPromptTemplate {
  const directive = '{{show_once}}';
  function source({ text, path }: ResolvedPromptFragment) {
    const marked = text.startsWith(directive);
    if (marked && options.host.kind === 'record-initializer')
      fail(options.host, options.name, path, 'show_once is not allowed in record initialization');
    const body = marked ? text.slice(directive.length) : text;
    if (marked && !body.trim()) fail(options.host, options.name, path, 'empty show_once template');
    return { body, marked };
  }
  const host = source(options);
  if (!host.body.trim()) fail(options.host, options.name, options.path, 'empty template');
  const effective: CompiledPromptToken[] = [];
  const intervals: TokenInterval[] = [];
  for (const token of parse(options.host, options.name, host.body)) {
    if (token.kind !== 'fragment') {
      effective.push(token);
      continue;
    }
    const selected = options.resolveFragment(token.id);
    const fragment = source(selected);
    const fragmentTokens = parse(options.host, options.name, fragment.body);
    if (fragmentTokens.some((candidate) => candidate.kind === 'fragment'))
      fail(
        options.host,
        options.name,
        options.path,
        `fragment '${token.id}' selected from '${selected.path}' contains a fragment include`,
      );
    if (fragment.marked) {
      if (host.marked) fail(options.host, options.name, selected.path, 'overlapping show_once');
      if (
        fragmentTokens.some(
          (t) =>
            t.kind === 'placeholder' &&
            (t.key === 'contractDescription' ||
              (options.host.kind === 'record-context' && t.key !== 'cardType')),
        )
      )
        fail(
          options.host,
          options.name,
          selected.path,
          'show_once fragment contains a protected slot',
        );
      intervals.push(
        Object.freeze({ start: effective.length, end: effective.length + fragmentTokens.length }),
      );
    }
    effective.push(...(fragmentTokens as readonly CompiledPromptToken[]));
  }
  if (host.marked) {
    if (!effective.length)
      fail(options.host, options.name, options.path, 'empty show_once expansion');
    intervals.push(Object.freeze({ start: 0, end: effective.length }));
  }
  const allowed = PLACEHOLDERS[options.host.kind];
  for (const token of effective)
    if (token.kind === 'placeholder' && !allowed.has(token.key))
      fail(options.host, options.name, token.key, 'unknown or inapplicable placeholder');
  if (options.host.kind === 'workflow-agent') {
    const count = effective.filter(
      (token) => token.kind === 'placeholder' && token.key === 'contractDescription',
    ).length;
    if (count !== 1)
      fail(
        options.host,
        options.name,
        options.path,
        `effective workflow-agent template must contain {{contractDescription}} exactly once; found ${count}`,
      );
  }
  if (options.host.kind === 'record-context') {
    for (const [keys, minimum, maximum] of [
      [['recordSelection'], 1, 1],
      [['recordContent', 'recordDataOrWrite'], 0, 1],
    ] as const) {
      const count = effective.filter(
        (token) => token.kind === 'placeholder' && keys.some((key) => token.key === key),
      ).length;
      if (count < minimum || count > maximum)
        fail(
          options.host,
          options.name,
          options.path,
          `effective record-context template requires ${keys.join(' or ')} ${minimum}..${maximum} times; found ${count}`,
        );
    }
  }
  return Object.freeze({
    tokens: Object.freeze(effective),
    ...(intervals.length ? { markedTokens: Object.freeze(intervals) } : {}),
  });
}

export function renderCompiledPrompt(
  host: PromptHost,
  name: string,
  compiled: CompiledPromptTemplate,
  variables: PromptTemplateVariables,
): RenderedText {
  let output = '';
  const spans = [];
  let start = 0;
  for (const [index, token] of compiled.tokens.entries()) {
    const interval = compiled.markedTokens?.[spans.length];
    if (interval?.start === index) start = output.length;
    if (token.kind === 'literal') output += token.text;
    else {
      if (!Object.prototype.hasOwnProperty.call(variables, token.key))
        fail(host, name, token.key, 'missing variable');
      output += variables[token.key];
    }
    if (interval?.end === index + 1) spans.push({ start, end: output.length });
  }
  return spans.length
    ? { text: output, show_once: parseShowOnce(output, spans) }
    : { text: output };
}

type PromptArtifact = Readonly<{ compiled: CompiledPromptTemplate }>;
type RegistryWorkflows = Readonly<{
  selectedGlobalParticipants: ReadonlyMap<AgentName, Readonly<{ prompt: PromptArtifact }>>;
  cardTypes: ReadonlyMap<
    CardTypeName,
    Readonly<{
      states: ReadonlyMap<
        string,
        | Readonly<{
            kind: 'node';
            execution:
              | Readonly<{
                  kind: 'agent';
                  agent: Readonly<{ name: AgentName }>;
                  selectedAgentPrompt: PromptArtifact;
                }>
              | Readonly<{ kind: 'action' }>;
          }>
        | Readonly<{ kind: 'ready' | 'entry' | 'terminal' }>
      >;
    }>
  >;
}>;

export function createPromptTemplateRegistry(workflows: RegistryWorkflows): PromptTemplateRegistry {
  const workflowTemplates = new Map<CardTypeName, ReadonlyMap<AgentName, CompiledPromptTemplate>>();
  for (const [cardType, workflow] of workflows.cardTypes) {
    const templates = new Map<AgentName, CompiledPromptTemplate>();
    for (const node of workflow.states.values())
      if (node.kind === 'node' && node.execution.kind === 'agent')
        templates.set(node.execution.agent.name, node.execution.selectedAgentPrompt.compiled);
    workflowTemplates.set(cardType, templates);
  }
  return Object.freeze({
    render(
      host: AgentPromptHost,
      agentName: AgentName,
      variables: PromptTemplateVariables,
    ): RenderedText {
      const compiled =
        host.kind === 'global-agent'
          ? workflows.selectedGlobalParticipants.get(agentName)?.prompt.compiled
          : workflowTemplates.get(host.cardType)?.get(agentName);
      if (!compiled) fail(host, agentName, agentName, 'inactive prompt pair');
      return renderCompiledPrompt(host, agentName, compiled, variables);
    },
  });
}
