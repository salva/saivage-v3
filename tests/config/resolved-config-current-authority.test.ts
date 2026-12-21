import { projectEffectiveConfigForOutbound } from '../../src/config/effective-config-outbound.js';
import { afterEach,describe,expect,it,jest } from '@jest/globals';
import { appendFileSync,cpSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { TEST_SAIVAGE_CONFIG, textChatConfig } from '../helpers/test-saivage-config.js';
import { specializedCardTypes } from '../helpers/specialized-config.js';
import { DEFAULT_SAIVAGE_CONFIG, resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { effectiveSaivageConfigSchema, saivageConfigSchema } from '../../src/schemas/index.js';
import type { ReconfigureParams } from '../../src/config/index.js';
import * as YAML from 'yaml';

const roots:string[]=[];afterEach(()=>{while(roots.length)rmSync(roots.pop()!,{recursive:true,force:true});});
function root(){const value=mkdtempSync(join(tmpdir(),'resolved-config-current-'));roots.push(value);return value;}
function materializeClassicTypedPrompts(projectRoot:string){cpSync(resolveSystemTemplate('classic-typed').promptRoot,join(projectRoot,'.saivage','config','prompts'),{recursive:true});}

const missingRouteMessage =
  "Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes.";

describe('restart-only resolved configuration authority',()=>{
  it('creates fresh model collections without defaulting missing effective sections', () => {
    const models = { routes: TEST_SAIVAGE_CONFIG.models.routes, profiles: { demo: {} } };
    const source = { ...TEST_SAIVAGE_CONFIG, models };
    const first = saivageConfigSchema.parse(source);
    first.models.profiles.demo!.preferred.push('first');
    first.models.failover.demo = ['first'];
    const second = saivageConfigSchema.parse(source);
    expect(second.models.profiles.demo).toStrictEqual({ preferred: [], allowed: [] });
    expect(second.models.failover).toStrictEqual({});
    expect(second.models.equivalents).not.toBe(first.models.equivalents);
    expect(effectiveSaivageConfigSchema.safeParse({ ...TEST_SAIVAGE_CONFIG, server: {} }).success).toBe(false);
  });
  it.each([
    [undefined, '0.0.0.0', 8080],
    [{}, '0.0.0.0', 8080],
    [{ host: 'localhost' }, 'localhost', 8080],
    [{ port: 8123 }, '0.0.0.0', 8123],
    [{ host: 'localhost', port: 8123 }, 'localhost', 8123],
  ] as const)('fills only missing server fields through source and effective reads (%#)', (server, host, port) => {
    const authority = createTestConfigAuthority(root());
    const source = YAML.parse(readFileSync(authority.path, 'utf8'));
    if (server === undefined) delete source.server;
    else source.server = server;
    writeFileSync(authority.path, YAML.stringify(source));
    const parsed = saivageConfigSchema.parse(source);
    expect(parsed.server).toEqual({ host, port });
    parsed.server.port = 9000;
    expect(saivageConfigSchema.parse(source).server).toEqual({ host, port });
    expect(authority.loadEffective().config.server).toEqual({ host, port });
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: 8181 })).toMatchObject({ success: true });
    expect(authority.loadEffective().config.server).toEqual({ host, port: 8181 });
  });
  it.each(['low', 'medium', 'high', 'xhigh', 'max'] as const)('compiles %s structurally for direct and profile routes', reasoning_effort => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.models.routes.analyst!.reasoning_effort = reasoning_effort;
    config.models.profiles.selected = { preferred: ['test-model'], allowed: [] };
    config.models.routes.selected = { profile: 'selected', temperature: 0, max_tokens: 200, reasoning_effort };
    const authority = createTestConfigAuthority(root(), { config });
    const current = authority.loadEffective();
    expect(current.workflows.analyst.model.reasoningEffort).toBe(reasoning_effort);
    expect(Object.isFrozen(current.workflows.analyst.model)).toBe(true);
    expect(authority.applyChange({ action: 'set_agent_model_route', agent: 'analyst', model_route: 'selected' }))
      .toMatchObject({ success: true, requires_restart: true });
    expect(current.workflows.analyst.modelRoute).toBe('analyst');
    expect(authority.loadEffective().workflows.analyst.model.reasoningEffort).toBe(reasoning_effort);
  });

  it.each([
    ...['minimal', 'none', 'HIGH', ' low', 'private-value', '', null, 1, false, { effort: 'low' }]
      .map(reasoning_effort => ({ reasoning_effort })),
    { reasoningEffort: 'high' }, { variant: 'max' }, { reasoning: { effort: 'low' } },
  ])('refuses invalid route input without echoing dynamic values (%#)', extra => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    Object.assign(config.models.routes.analyst!, extra);
    expect(() => createTestConfigAuthority(root(), { config }).loadEffective())
      .toThrow(/^Configuration validation failed: models\/routes: [a-z_]+\.$/);
  });
  it.each([
    ['providers: {test: {apiKey: inert-value, apiKey: inert-value}}\n', /^Configuration YAML syntax invalid at line 1, column \d+\.$/],
    ['server: {}\n---\nproviders: {}\n', /^Configuration YAML syntax invalid at line 2, column \d+\.$/],
    ['- inert-value\n', /^Configuration root must be a mapping\.$/],
    ['providers: { test: { apiKey: *inert-value } }\n', /^Configuration YAML conversion failed\.$/],
    ['providers: &loop { test: { apiKey: *loop } }\n', /^Configuration interpolation failed\.$/],
  ])('exposes the YAML or interpolation stage without source content (%#)', (source, failure) => {
    const authority = createTestConfigAuthority(root());
    writeFileSync(authority.path, source);
    expect(() => authority.loadEffective()).toThrow(failure);
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: 8181 }))
      .toEqual({ success: false, fieldPath: '/', message: expect.stringMatching(failure) });
    expect(readFileSync(authority.path, 'utf8')).toBe(source);
  });

  it('distinguishes missing and unreadable selected inputs without forwarding filesystem errors', () => {
    const authority = createTestConfigAuthority(root());
    rmSync(authority.path);
    expect(() => authority.readDocument()).toThrow(/^Configuration not found\.$/);
    mkdirSync(authority.path);
    expect(() => authority.readDocument()).toThrow(/^Configuration could not be read\.$/);
  });

  it('loads and compiles selected source larger than the Files preview cap', () => {
    const authority = createTestConfigAuthority(root());
    appendFileSync(authority.path, `\n#${'x'.repeat(1_048_576)}\n`);
    const effective = authority.loadEffective();
    expect(effective.config.server.port).toBe(TEST_SAIVAGE_CONFIG.server.port);
    expect(effective.workflows.analyst.modelRoute).toBe('analyst');
  });

  it('does not emit YAML conversion warnings containing selected mapping keys', () => {
    const authority = createTestConfigAuthority(root());
    const source = '? [inert-collection-key]\n: inert-value\n';
    writeFileSync(authority.path, source);
    const document = YAML.parseDocument(source);
    const warn = jest.spyOn(process, 'emitWarning').mockImplementation(() => {});
    try {
      expect(() => authority.loadEffective()).toThrow(/^Configuration validation failed: /);
      expect(() => authority.validateDocument(document)).toThrow(/^Configuration validation failed: /);
      expect(document.options.logLevel).toBe('warn');
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('reports only a fixed schema prefix and issue code when a record key and value are private', () => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    const authority = createTestConfigAuthority(root(), {
      config: {
        ...config,
        providers: { 'inert-private-provider': { apiKey: { 'inert-private-key': 'inert-private-value' } } },
      },
    });
    const before = readFileSync(authority.path);
    const message = 'Configuration validation failed: providers: invalid_type.';
    expect(() => authority.loadEffective()).toThrow(message);
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: 8181 }))
      .toEqual({ success: false, fieldPath: 'providers', message });
    expect(readFileSync(authority.path)).toEqual(before);
  });

  it('validates only the selected MCP entry for single lookup and does not echo dynamic names or env values', () => {
    const authority = createTestConfigAuthority(root(), {
      config: {
        mcpServers: {
          available: { format_version: 1, policy: { controllerCardId: 'project', exposure: 'card' }, transport: 'stdio', command: 'inert-command' },
          'inert-private-entry': { transport: '${SYNTHETIC_MCP_TRANSPORT}' },
        },
      },
      environment: { SYNTHETIC_MCP_TRANSPORT: 'inert-private-transport' },
    });
    expect(authority.loadMcpServer('absent')).toBeUndefined();
    expect(authority.loadMcpServer('available')).toMatchObject({ transport: 'stdio', command: 'inert-command' });
    const failure = /^Configuration validation failed: mcpServers: invalid_union\.$/;
    expect(() => authority.loadMcpServer('inert-private-entry')).toThrow(failure);
    expect(() => authority.loadMcpServers()).toThrow(failure);
  });

  it.each([true, false])('does not inject agent selection when card types are omitted: %s', (omit) => {
    const config = structuredClone(DEFAULT_SAIVAGE_CONFIG);
    delete config.agents.reviewer!.project_descendant_delivery;
    if (omit) Reflect.deleteProperty(config, 'card_types');
    const selected = createTestConfigAuthority(root(), { config, prompts:'project' }).loadEffective();
    expect(selected.config.agents.reviewer).not.toHaveProperty('project_descendant_delivery');
    expect(selected.workflows.cardTypes.get('project')!.states.get('node:review'))
      .toMatchObject({ descendantContext: { delivery: 'inventory' } });
  });

  it('resolves omitted card types to the complete Lean default',()=>{
    const globals=structuredClone(DEFAULT_SAIVAGE_CONFIG) as Record<string,unknown>;delete globals.card_types;
    const omitted=createTestConfigAuthority(root(),{config:globals,prompts:'project'}).loadEffective();
    const explicit=createTestConfigAuthority(root(),{config:DEFAULT_SAIVAGE_CONFIG,prompts:'project'}).loadEffective();
    expect(omitted.config).toEqual(DEFAULT_SAIVAGE_CONFIG);
    expect(projectEffectiveConfigForOutbound(omitted.config).card_types).toEqual(DEFAULT_SAIVAGE_CONFIG.card_types);
    expect(omitted.config.card_types).toEqual(resolveSystemTemplate('lean').config.card_types);
    expect(omitted.workflows.cardTypeVocabulary).toEqual(explicit.workflows.cardTypeVocabulary);
    expect(omitted.workflows.cardTypes.get('code')!.states.has('node:execute')).toBe(true);
  });
  it('does not inject Manager or other agents when typed globals omit the map', () => {
    const globals = structuredClone(TEST_SAIVAGE_CONFIG) as Record<string, unknown>;
    delete globals.card_types;
    const authority = createTestConfigAuthority(root(), { config: globals, prompts: 'project' });
    expect(() => authority.loadEffective()).toThrow(/workflow compilation failed/);
  });

  it('preserves explicit typed inputs, resolves each shared hole to Lean and refuses missing typed-only hosts', () => {
    const projectRoot = root();
    materializeClassicTypedPrompts(projectRoot);
    const authority = createTestConfigAuthority(projectRoot, { config: TEST_SAIVAGE_CONFIG, prompts: 'project' });
    const typed = authority.loadEffective();
    expect(projectEffectiveConfigForOutbound(typed.config).card_types).toEqual(TEST_SAIVAGE_CONFIG.card_types);
    expect(typed.workflows.cardTypes.get('code')!.states.has('node:red')).toBe(true);
    expect(typed.workflows.cardTypes.get('code')!.states.has('node:execute')).toBe(false);
    const shared = 'agents/_shared/planner.md';
    const installed = join(projectRoot, '.saivage/config/prompts');
    const local = readFileSync(join(installed, shared), 'utf8');
    rmSync(join(installed, shared));
    const lean = join(resolveSystemTemplate('lean').promptRoot, shared);
    const node = authority.loadEffective().workflows.cardTypes.get('project')!.states.get('node:plan')!;
    if (node.kind !== 'node' || node.execution.kind !== 'agent') throw new Error('Expected plan');
    expect(node.execution.selectedAgentPrompt.path).toBe(lean);
    expect(readFileSync(lean, 'utf8')).not.toBe(local);
    rmSync(join(installed, 'process/_shared/specialized-plan.md'));
    expect(() => authority.loadEffective()).toThrow(/workflow compilation failed/);
  });
  it('selects a complete detached custom map without merging defaults',()=>{
    const projectRoot=root();materializeClassicTypedPrompts(projectRoot);
    const card_types=specializedCardTypes();
    card_types.project!.permitted_child_types=['goal'];
    const custom={project:card_types.project!,goal:{...card_types.goal!,permitted_child_types:[]}};
    const selected=createTestConfigAuthority(projectRoot,{config:{...structuredClone(TEST_SAIVAGE_CONFIG),card_types:custom}}).loadEffective();
    expect(Object.keys(selected.config.card_types)).toEqual(['project','goal']);
    expect(selected.workflows.cardTypes.get('project')!.states.get('node:review'))
      .toMatchObject({ descendantContext: { delivery: 'on_demand' } });
    selected.config.card_types.project!.permitted_child_types.pop();
    expect(resolveSystemTemplate('classic-typed').config.card_types!.project!.permitted_child_types).toHaveLength(8);
    expect(custom.project.permitted_child_types).toEqual(['goal']);
  });
  it('rejects the deleted card_type_set selector as an unknown source key without fallback or merge', () => {
    const globals = structuredClone(DEFAULT_SAIVAGE_CONFIG) as Record<string, unknown>;
    delete globals.card_types;
    for (const config of [
      { ...globals, card_type_set: 'standard' },
      { ...globals, card_type_set: 'unknown' },
      { ...globals, card_type_set: 'standard', card_types: DEFAULT_SAIVAGE_CONFIG.card_types },
    ]) {
      expect(() => createTestConfigAuthority(root(), { config }).loadEffective())
        .toThrow(/^Configuration validation failed: <root>: unrecognized_keys\.$/);
    }
  });
  it('preserves explicit nested model-equivalence arrays exactly',()=>{const config=structuredClone(TEST_SAIVAGE_CONFIG);config.models.equivalents=[['base-model','equivalent-model'],['other-model']];const effective=createTestConfigAuthority(root(),{config}).loadEffective();expect(effective.config.models.equivalents).toEqual([['base-model','equivalent-model'],['other-model']]);});
  it('rejects a legacy string-valued model-equivalence mapping at the selected YAML boundary',()=>{const config={...structuredClone(TEST_SAIVAGE_CONFIG),models:{...structuredClone(TEST_SAIVAGE_CONFIG.models),equivalents:{'base-model':'equivalent-model'}}};const authority=createTestConfigAuthority(root(),{config});expect(()=>authority.loadEffective()).toThrow(/Configuration validation failed: models\/equivalents:/);});
  it('rejects a complete model-equivalence mapping when one member was formerly discarded',()=>{const config={...structuredClone(TEST_SAIVAGE_CONFIG),models:{...structuredClone(TEST_SAIVAGE_CONFIG.models),equivalents:{'base-model':['equivalent-model'],malformed:7}}};const authority=createTestConfigAuthority(root(),{config});expect(()=>authority.loadEffective()).toThrow(/Configuration validation failed: models\/equivalents:/);});
  it('validates the complete candidate before replacement and never mutates the current compiled artifact',()=>{const projectRoot=root();const authority=createTestConfigAuthority(projectRoot);const current=authority.loadEffective();const result=authority.applyChange({action:'set_agent_model_route',agent:'analyst',model_route:'executor'});expect(result).toMatchObject({success:true,requires_restart:true});expect(current.workflows.analyst.modelRoute).toBe('analyst');expect(authority.loadEffective().workflows.analyst.modelRoute).toBe('executor');expect(current.workflows).not.toBe(authority.loadEffective().workflows);});
  it('corrects a schema-valid compiler-only current error while ordinary reads still reject it', () => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.agents.analyst!.model_route = 'missing-route';
    expect(saivageConfigSchema.safeParse(config).success).toBe(true);
    expect(effectiveSaivageConfigSchema.safeParse(config).success).toBe(true);
    const authority = createTestConfigAuthority(root(), { config });
    expect(() => authority.loadEffective()).toThrow(new Error(missingRouteMessage));
    expect(authority.applyChange({ action: 'set_agent_model_route', agent: 'analyst', model_route: 'executor' }))
      .toMatchObject({ success: true, requires_restart: true, config: { agents: { analyst: { model_route: 'executor' } } } });
    expect(YAML.parse(readFileSync(authority.path, 'utf8')).agents.analyst.model_route).toBe('executor');
    expect(authority.loadEffective().workflows.analyst.modelRoute).toBe('executor');
  });

  it.each(['missing-route', 'constructor'])('rejects an absent own route %s without replacing selected bytes', (modelRoute) => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.agents.analyst!.model_route = modelRoute;
    expect(saivageConfigSchema.safeParse(config).success).toBe(true);
    expect(effectiveSaivageConfigSchema.safeParse(config).success).toBe(true);
    const authority = createTestConfigAuthority(root(), { config });
    const before = readFileSync(authority.path);
    expect(() => authority.loadEffective()).toThrow(new Error(missingRouteMessage));
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: 8181 }))
      .toEqual({ success: false, fieldPath: '/', message: missingRouteMessage });
    expect(readFileSync(authority.path)).toEqual(before);
  });

  it('compiles an explicitly configured own constructor route', () => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    const route = config.models.routes.analyst!;
    config.models.routes = { ...config.models.routes, constructor: { ...route } };
    config.agents.analyst!.model_route = 'constructor';
    const effective = createTestConfigAuthority(root(), { config }).loadEffective();
    expect(Object.hasOwn(effective.config.models.routes, 'constructor')).toBe(true);
    expect(effective.workflows.analyst).toMatchObject({
      modelRoute: 'constructor',
      model: { orderedModelIds: route.candidates, temperature: route.temperature, maxTokens: route.max_tokens },
    });
  });

  it('keeps a schema-valid missing routing profile failure generic and does not publish', () => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    const { candidates: _candidates, ...route } = config.models.routes.analyst!;
    config.models.routes.analyst = { ...route, profile: 'inert-missing-profile' };
    expect(saivageConfigSchema.safeParse(config).success).toBe(true);
    expect(effectiveSaivageConfigSchema.safeParse(config).success).toBe(true);
    const authority = createTestConfigAuthority(root(), { config });
    const before = readFileSync(authority.path);
    const message = 'Configuration workflow compilation failed.';
    expect(() => authority.loadEffective()).toThrow(new Error(message));
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: 8181 }))
      .toEqual({ success: false, fieldPath: '/', message });
    expect(readFileSync(authority.path)).toEqual(before);
  });

  it('rejects schema-invalid current data before even a correcting edit', () => {
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.server.port = -1;
    const authority = createTestConfigAuthority(root(), { config });
    const before = readFileSync(authority.path);
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: 8181 }))
      .toMatchObject({ success: false, fieldPath: 'server/port', message: expect.stringContaining('Configuration validation failed: server/port:') });
    expect(readFileSync(authority.path)).toEqual(before);
  });

  it('rejects a schema-invalid edited candidate without replacement', () => {
    const authority = createTestConfigAuthority(root());
    const before = readFileSync(authority.path);
    expect(authority.applyChange({ action: 'set_server_setting', key: 'port', value: -1 }))
      .toEqual({ success: false, fieldPath: 'server/port', message: 'Configuration validation failed: server/port: too_small.' });
    expect(readFileSync(authority.path)).toEqual(before);
  });

  it.each<[ReconfigureParams, string, string]>([
    [{ action: 'set_agent_model_route', agent: 'missing', model_route: 'executor' }, 'agents/missing', "Unknown agent 'missing'."],
    [{ action: 'set_agent_model_route', agent: 'analyst', model_route: 'missing-route' }, 'models/routes/missing-route', "Unknown model route 'missing-route'."],
    [{ action: 'set_model_failover', for_model: 'missing-model', ordered_failover_models: [] }, 'models/failover/missing-model', "Unknown model 'missing-model'."],
    [{ action: 'set_model_failover', for_model: 'test-model', ordered_failover_models: ['missing-target'] }, 'models/failover/test-model', "Unknown failover model 'missing-target'."],
  ])('denies unsupported membership without publication: %j', (mutation, fieldPath, message) => {
    const authority = createTestConfigAuthority(root());
    const before = readFileSync(authority.path);
    expect(authority.applyChange(mutation)).toEqual({ success: false, fieldPath, message });
    expect(readFileSync(authority.path)).toEqual(before);
  });

  it('preserves source comments, placeholders and omitted card types and returns only frozen candidate warnings', () => {
    const config = textChatConfig(DEFAULT_SAIVAGE_CONFIG) as Record<string, unknown>;
    delete config.card_types;
    config.server = { port: 8080, host: '${UNSET_HOST}' };
    config.providers = { ...TEST_SAIVAGE_CONFIG.providers, test: { ...TEST_SAIVAGE_CONFIG.providers.test, apiKey: '${UNSET_KEY}', baseUrl: '${TEST_ENDPOINT}' } };
    const authority = createTestConfigAuthority(root(), { config, prompts: 'project', environment: { TEST_ENDPOINT: 'https://example.invalid/v1' } });
    writeFileSync(authority.path, `# unrelated operator comment\n${readFileSync(authority.path, 'utf8')}`);
    expect(authority.loadEffective().warnings).toEqual([
      "Environment variable 'UNSET_KEY' is not set.",
      "Environment variable 'UNSET_HOST' is not set.",
    ]);
    const result = authority.applyChange({ action: 'set_server_setting', key: 'host', value: '127.0.0.1' });
    expect(result.success).toBe(true);
    if (!result.success) throw new Error(result.message);
    expect(result.warnings).toEqual(["Environment variable 'UNSET_KEY' is not set."]);
    expect(Object.isFrozen(result.warnings)).toBe(true);
    expect(result.config.card_types).toEqual(DEFAULT_SAIVAGE_CONFIG.card_types);
    expect(result.config.providers.test!.baseUrl).toBe('https://example.invalid/v1');
    const source = readFileSync(authority.path, 'utf8');
    expect(source).toContain('# unrelated operator comment');
    expect(source).toContain('${UNSET_KEY}');
    expect(source).toContain('${TEST_ENDPOINT}');
    expect(YAML.parse(source)).not.toHaveProperty('card_types');
    expect(YAML.parse(source).server.host).toBe('127.0.0.1');
  });
});
