import { readFileSync } from 'node:fs';
import * as YAML from 'yaml';
import { z } from 'zod';

import {
  effectiveSaivageConfigSchema,
  saivageConfigSchema,
  type SaivageConfig,
  type McpServerConfig,
  mcpServerEntrySchema,
} from '../schemas/index.js';
import { interpolateValue, type EnvironmentSource } from './env-interpolation.js';
import { replaceConfigYaml } from './config-file.js';
import {
  compileProjectWorkflows,
  MissingAgentModelRouteError,
  type CompiledProjectWorkflows,
  type WorkflowCompileOptions,
} from '../runtime/runtime-api.js';
import { throwIfPublicationOutcomeUnknown } from '../contracts/index.js';
import { decodeTextBuffer } from '../utils/index.js';
import { DEFAULT_SYSTEM_TEMPLATE, resolveSystemTemplate } from './system-templates/registry.js';

export type ConfigMutation =
  | { readonly kind: 'set_agent_model_route'; readonly agent: string; readonly modelRoute: string }
  | {
      readonly kind: 'set_model_failover';
      readonly forModel: string;
      readonly orderedFailoverModels: readonly string[];
    }
  | { readonly kind: 'set_server_setting'; readonly key: 'port'; readonly value: number }
  | { readonly kind: 'set_server_setting'; readonly key: 'host'; readonly value: string };

type ConfigMutationResult =
  | {
      readonly success: true;
      readonly config: SaivageConfig;
      readonly warnings: readonly string[];
      readonly requires_restart: true;
    }
  | { readonly success: false; readonly fieldPath: string; readonly message: string };

type ConfigDocument = YAML.Document.Parsed<YAML.ParsedNode, true>;
type RawConfig = Record<string, unknown>;
type ConfigPreview =
  | { kind: 'effective'; config: SaivageConfig }
  | { kind: 'oversize'; size: number }
  | { kind: 'non-text' };

export interface ResolvedConfigAuthority {
  readonly path: string;
  loadMcpServer(name: string): McpServerConfig | undefined;
  loadMcpServers(): Record<string, McpServerConfig>;
  readDocument(): ConfigDocument;
  validateDocument(document: ConfigDocument): {
    config: SaivageConfig;
    workflows: CompiledProjectWorkflows;
    warnings: readonly string[];
  };
  loadEffective(): {
    config: SaivageConfig;
    workflows: CompiledProjectWorkflows;
    warnings: readonly string[];
  };
  loadEffectivePreview(maxSourceBytes: number, classifyText: boolean): ConfigPreview;
  applyChange(mutation: ConfigMutation): ConfigMutationResult;
}

function isRecord(value: unknown): value is RawConfig {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class ConfigAuthorityError extends Error {
  constructor(
    message: string,
    readonly fieldPath?: string,
  ) {
    super(message);
  }
}

function configStage<T>(message: string, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    throw new ConfigAuthorityError(message);
  }
}

function documentObject(document: ConfigDocument, lines?: YAML.LineCounter): RawConfig {
  const diagnostic = document.errors[0];
  if (diagnostic) {
    const location = lines?.linePos(diagnostic.pos[0]) ?? diagnostic.linePos?.[0];
    const suffix = location ? ` at line ${location.line}, column ${location.col}` : '';
    throw new ConfigAuthorityError(`Configuration YAML syntax invalid${suffix}.`);
  }
  const value = configStage('Configuration YAML conversion failed.', () => {
    // YAML can emit collection keys during conversion, outside its thrown diagnostics.
    if (document.options.logLevel === 'warn' || document.options.logLevel === 'debug') {
      const quiet = document.clone();
      quiet.options.logLevel = 'error';
      return quiet.toJS() as unknown;
    }
    return document.toJS() as unknown;
  });
  if (!isRecord(value)) throw new ConfigAuthorityError('Configuration root must be a mapping.');
  return value;
}

function parseDocument(source: string): ConfigDocument {
  const lines = new YAML.LineCounter();
  const document = configStage('Configuration YAML syntax invalid.', () =>
    YAML.parseDocument(source, { prettyErrors: false, lineCounter: lines, logLevel: 'error' }),
  );
  documentObject(document, lines);
  return document;
}

function parseConfig<T extends z.ZodTypeAny>(
  schema: T,
  value: unknown,
  section: readonly string[] = [],
): z.output<T> {
  const parsed = configStage('Configuration validation failed.', () => schema.safeParse(value));
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0]!;
  const path = [...section];
  let field: z.ZodTypeAny = schema;
  for (const part of issue.path) {
    while (field instanceof z.ZodDefault || field instanceof z.ZodOptional) {
      field = field instanceof z.ZodDefault ? field.removeDefault() : field.unwrap();
    }
    // Only fixed object fields are reportable, not record keys or array indices.
    if (
      !(field instanceof z.ZodObject) ||
      typeof part !== 'string' ||
      !Object.hasOwn(field.shape, part)
    )
      break;
    path.push(part);
    field = field.shape[part];
  }
  const fieldPath = path.join('/');
  throw new ConfigAuthorityError(
    `Configuration validation failed: ${fieldPath || '<root>'}: ${issue.code}.`,
    fieldPath || '/',
  );
}

class ResolvedConfigAuthorityImpl implements ResolvedConfigAuthority {
  readonly path: string;
  readonly #interpolationEnvironment: EnvironmentSource;
  readonly #compileOptions: WorkflowCompileOptions;

  constructor(
    path: string,
    interpolationEnvironment: EnvironmentSource,
    compileOptions: WorkflowCompileOptions,
  ) {
    this.path = path;
    this.#interpolationEnvironment = Object.freeze({ ...interpolationEnvironment });
    this.#compileOptions = Object.freeze({ ...compileOptions });
    Object.freeze(this);
  }

  readDocument(): ConfigDocument {
    return parseDocument(this.readSource().toString('utf8'));
  }

  private readSource(): Buffer {
    try {
      return readFileSync(this.path);
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new ConfigAuthorityError('Configuration not found.');
      throw new ConfigAuthorityError('Configuration could not be read.');
    }
  }

  validateDocument(document: ConfigDocument): {
    config: SaivageConfig;
    workflows: CompiledProjectWorkflows;
    warnings: readonly string[];
  } {
    const { config, warnings } = this.decodeDocument(document);
    try {
      return { config, workflows: compileProjectWorkflows(config, this.#compileOptions), warnings };
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      throw new ConfigAuthorityError(
        error instanceof MissingAgentModelRouteError
          ? error.message
          : 'Configuration workflow compilation failed.',
      );
    }
  }

  private decodeDocument(document: ConfigDocument): {
    config: SaivageConfig;
    warnings: readonly string[];
  } {
    const { value, warnings } = this.interpolate(documentObject(document));
    const source = parseConfig(saivageConfigSchema, value);
    const config = parseConfig(effectiveSaivageConfigSchema, {
      ...source,
      card_types:
        source.card_types ??
        structuredClone(resolveSystemTemplate(DEFAULT_SYSTEM_TEMPLATE).config.card_types),
    });
    return {
      config,
      warnings: Object.freeze([...warnings]),
    };
  }

  private interpolate(value: unknown) {
    return configStage('Configuration interpolation failed.', () =>
      interpolateValue(value, this.#interpolationEnvironment),
    );
  }

  loadEffective(): {
    config: SaivageConfig;
    workflows: CompiledProjectWorkflows;
    warnings: readonly string[];
  } {
    return this.validateDocument(this.readDocument());
  }

  loadEffectivePreview(maxSourceBytes: number, classifyText: boolean): ConfigPreview {
    const buffer = this.readSource();
    if (buffer.length > maxSourceBytes) return { kind: 'oversize', size: buffer.length };
    const source = classifyText ? decodeTextBuffer(buffer) : buffer.toString('utf8');
    if (source === null) return { kind: 'non-text' };
    return { kind: 'effective', config: this.validateDocument(parseDocument(source)).config };
  }

  loadMcpServer(name: string): McpServerConfig | undefined {
    const servers = this.readDocument().get('mcpServers', true);
    if (servers === undefined) return undefined;
    if (!YAML.isMap(servers))
      throw new ConfigAuthorityError('mcpServers must be a mapping.', 'mcpServers');
    const selected = servers.get(name, true) as YAML.Node | undefined;
    if (selected === undefined) return undefined;
    const node = configStage('Configuration YAML conversion failed.', () => selected.toJSON());
    return parseConfig(mcpServerEntrySchema, this.interpolate(node).value, ['mcpServers']);
  }

  loadMcpServers(): Record<string, McpServerConfig> {
    const servers = this.readDocument().get('mcpServers', true);
    if (servers === undefined) return {};
    if (!YAML.isMap(servers))
      throw new ConfigAuthorityError('mcpServers must be a mapping.', 'mcpServers');
    const node = configStage('Configuration YAML conversion failed.', () => servers.toJSON());
    return parseConfig(
      saivageConfigSchema.shape.mcpServers.unwrap(),
      this.interpolate(node).value,
      ['mcpServers'],
    );
  }

  applyChange(mutation: ConfigMutation): ConfigMutationResult {
    try {
      const document = this.readDocument();
      const current = this.decodeDocument(document).config;
      const precondition = configStage('Configuration YAML edit failed.', () =>
        this.applyMutation(document, mutation, current),
      );
      if (precondition) return precondition;
      const effective = this.validateDocument(document);
      configStage('Configuration could not be written.', () =>
        replaceConfigYaml(this.path, document),
      );
      return {
        success: true as const,
        config: effective.config,
        warnings: effective.warnings,
        requires_restart: true,
      };
    } catch (error) {
      throwIfPublicationOutcomeUnknown(error);
      if (!(error instanceof ConfigAuthorityError)) throw error;
      return {
        success: false as const,
        fieldPath: error.fieldPath ?? '/',
        message: error.message,
      };
    }
  }

  private applyMutation(
    document: ConfigDocument,
    mutation: ConfigMutation,
    current: SaivageConfig,
  ): ConfigMutationResult | void {
    switch (mutation.kind) {
      case 'set_agent_model_route':
        if (!document.getIn(['agents', mutation.agent]))
          return {
            success: false,
            fieldPath: `agents/${mutation.agent}`,
            message: `Unknown agent '${mutation.agent}'.`,
          };
        if (!document.getIn(['models', 'routes', mutation.modelRoute]))
          return {
            success: false,
            fieldPath: `models/routes/${mutation.modelRoute}`,
            message: `Unknown model route '${mutation.modelRoute}'.`,
          };
        document.setIn(['agents', mutation.agent, 'model_route'], mutation.modelRoute);
        return;
      case 'set_model_failover':
        {
          const models = new Set<string>();
          for (const route of Object.values(current.models.routes)) {
            for (const model of route.candidates ?? []) models.add(model);
            if (route.profile)
              for (const model of [
                ...current.models.profiles[route.profile]!.preferred,
                ...current.models.profiles[route.profile]!.allowed,
              ])
                models.add(model);
          }
          for (const group of current.models.equivalents)
            for (const model of group) models.add(model);
          if (!models.has(mutation.forModel))
            return {
              success: false,
              fieldPath: `models/failover/${mutation.forModel}`,
              message: `Unknown model '${mutation.forModel}'.`,
            };
          for (const model of mutation.orderedFailoverModels)
            if (!models.has(model))
              return {
                success: false,
                fieldPath: `models/failover/${mutation.forModel}`,
                message: `Unknown failover model '${model}'.`,
              };
        }
        document.setIn(
          ['models', 'failover', mutation.forModel],
          [...mutation.orderedFailoverModels],
        );
        return;
      case 'set_server_setting':
        document.setIn(['server', mutation.key], mutation.value);
        return;
    }
  }
}

export function createResolvedConfigAuthority(input: {
  path: string;
  interpolationEnvironment: EnvironmentSource;
  projectRoot?: string;
  defaultPromptRoot?: string;
}): ResolvedConfigAuthority {
  return new ResolvedConfigAuthorityImpl(input.path, input.interpolationEnvironment, {
    projectRoot: input.projectRoot,
    defaultPromptRoot: input.defaultPromptRoot,
  });
}
