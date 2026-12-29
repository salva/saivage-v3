import { describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { verifyAgentToolDocs, verifyConfigDocs } from '../../scripts/verify-doc-routes.js';
import { copyInventoryFixture } from './doc-inventory-fixture.js';

const AGENTS = 'src/config/system-templates/classic-shared.ts';
const POLICY = 'src/contracts/oversight-tool-policy.ts';
const AGENT_SOURCES = [AGENTS, POLICY, 'src/contracts/index.ts'];
const CONFIG = 'src/schemas/saivage-config.ts';
const DOC = 'docs/architecture/system-architecture.md';

function withFixture(paths, testFn) {
  const root = mkdtempSync(join(tmpdir(), 'saivage-doc-inventory-'));
  try {
    if (paths.includes(AGENTS)) copyInventoryFixture(root);
    else {
      for (const path of paths) {
        const destination = join(root, path);
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, readFileSync(join(process.cwd(), path), 'utf8'));
      }
    }
    testFn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function rewrite(root, path, transform) {
  const fullPath = join(root, path);
  writeFileSync(fullPath, transform(readFileSync(fullPath, 'utf8')));
}

function replaceChecked(root, path, target, replacement) {
  rewrite(root, path, (source) => {
    expect(source).toContain(target);
    return source.replace(target, replacement);
  });
}

function failureTypes(result) {
  return result.failures.map((failure) => failure.type);
}

describe('source-derived named-agent tool inventory', () => {
  it('discovers the exact default named-agent inventories', () => {
    const result = verifyAgentToolDocs({ projectRoot: process.cwd() });
    expect(result.ok).toBe(true);
    expect(Object.fromEntries(result.expected)).toEqual({
      planner: [
        'diff_card_versions',
        'edit',
        'get_card',
        'get_card_version',
        'get_tree',
        'glob',
        'grep',
        'list_card_versions',
        'list_cards',
        'list_observed_collections',
        'query_observed_collections',
        'read',
        'read_record_version',
        'resolve_workspace_url',
        'webfetch',
        'websearch',
        'write',
      ],
      manager: [
        'activate_card',
        'cancel_card',
        'create_card',
        'diff_card_versions',
        'edit',
        'edit_card',
        'get_card',
        'get_card_version',
        'get_tree',
        'glob',
        'grep',
        'list_card_versions',
        'list_cards',
        'list_observed_collections',
        'query_observed_collections',
        'read',
        'read_record_version',
        'reopen_card',
        'resolve_workspace_url',
        'restart_child_conversation',
        'webfetch',
        'websearch',
        'write',
      ],
      'design-reviewer': [
        'diff_card_versions',
        'edit',
        'get_card_version',
        'glob',
        'grep',
        'list_card_versions',
        'list_observed_collections',
        'query_observed_collections',
        'read',
        'read_record_version',
        'resolve_workspace_url',
        'skill',
        'view_image',
        'webfetch',
        'websearch',
        'write',
      ],
      reviewer: [
        'diff_card_versions',
        'edit',
        'get_card_version',
        'glob',
        'grep',
        'list_card_versions',
        'list_observed_collections',
        'query_observed_collections',
        'read',
        'read_record_version',
        'resolve_workspace_url',
        'skill',
        'view_image',
        'webfetch',
        'websearch',
        'write',
      ],
      executor: [
        'apply_patch',
        'diff_card_versions',
        'edit',
        'get_card_version',
        'glob',
        'grep',
        'kill_process',
        'list_card_versions',
        'list_observed_collections',
        'mcp_server_control',
        'mcp_tool_call',
        'mcp_tools',
        'query_observed_collections',
        'read',
        'read_record_version',
        'resolve_workspace_url',
        'run_command',
        'skill',
        'view_image',
        'wait_process',
        'webfetch',
        'websearch',
        'write',
      ],
      analyst: [
        'apply_patch',
        'cancel_card',
        'create_card',
        'delete_card',
        'diff_card_versions',
        'edit',
        'get_card',
        'get_card_version',
        'get_status',
        'get_tree',
        'glob',
        'grep',
        'kill_process',
        'list_agent_sessions',
        'list_card_versions',
        'list_cards',
        'list_observed_collections',
        'list_processes_tool',
        'mcp_server_control',
        'mcp_tool_call',
        'mcp_tools',
        'navigate_back',
        'navigate_workspace',
        'pause_runtime',
        'query_observed_collections',
        'queue_notification',
        'read',
        'read_agent_session',
        'read_control_actions',
        'read_record_version',
        'read_runtime_errors',
        'read_runtime_events',
        'reconfigure',
        'reopen_card',
        'restart_server',
        'resume_runtime',
        'run_command',
        'show_config',
        'skill',
        'start_project',
        'stop_project',
        'view_image',
        'wait_process',
        'webfetch',
        'websearch',
        'write',
      ],
      oversight: [
        'diff_card_versions',
        'get_card',
        'get_card_version',
        'get_status',
        'get_tree',
        'glob',
        'grep',
        'list_agent_sessions',
        'list_card_versions',
        'list_cards',
        'list_processes_tool',
        'queue_notification',
        'read',
        'read_agent_session',
        'read_record_version',
        'read_runtime_errors',
        'read_runtime_events',
      ],
    });
  }, 15000);

  it('observes executable catalog changes', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      replaceChecked(root, AGENTS, "'apply_patch'", "'fixture_tool'");
      expect(verifyAgentToolDocs({ projectRoot: root }).expected.get('analyst')).toContain(
        'fixture_tool',
      );
    });
  }, 15000);
  it('rejects duplicate tools', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      replaceChecked(root, AGENTS, "'edit_card'", "'create_card'");
      expect(() => verifyAgentToolDocs({ projectRoot: root })).toThrow('Template inventory observer failed');
    });
  }, 15000);
  it('rejects undefined tools', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      replaceChecked(root, AGENTS, "'edit_card'", 'computedTool');
      expect(() => verifyAgentToolDocs({ projectRoot: root })).toThrow(
        'Template inventory observer failed',
      );
    });
  }, 15000);

  it('rejects duplicate documentation rows', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      const row = readFileSync(join(root, DOC), 'utf8').match(/^\| `planner` .*$/m)[0];
      replaceChecked(
        root,
        DOC,
        '<!-- saivage:agent-tools:end -->',
        `${row}\n<!-- saivage:agent-tools:end -->`,
      );
      expect(failureTypes(verifyAgentToolDocs({ projectRoot: root }))).toContain('duplicate-agent');
    });
  }, 15000);
  it('rejects unexpected documentation rows', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      replaceChecked(
        root,
        DOC,
        '<!-- saivage:agent-tools:end -->',
        '| `supervisor` | `` | `src/config/system-templates/lean/template.ts:1` |\n<!-- saivage:agent-tools:end -->',
      );
      expect(failureTypes(verifyAgentToolDocs({ projectRoot: root }))).toContain(
        'unexpected-agent',
      );
    });
  }, 15000);
  it('rejects malformed documentation rows', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      replaceChecked(root, DOC, '| `manager` | `activate_card', '| `manager` | activate_card');
      expect(failureTypes(verifyAgentToolDocs({ projectRoot: root }))).toContain(
        'malformed-agent-tool-row',
      );
    });
  }, 15000);

  it('consumes the Oversight tuple through its exact public reexport', () => {
    withFixture([...AGENT_SOURCES, DOC], (root) => {
      replaceChecked(root, POLICY, "'get_status'", "'fixture_observation'");
      const result = verifyAgentToolDocs({ projectRoot: root });
      expect(result.expected.get('oversight')).toContain('fixture_observation');
      expect(result.ok).toBe(false);
    });
  }, 15000);
  it.each([
      [POLICY, "'list_cards'", "'get_status'", 'contains duplicates'],
      [POLICY, "'list_cards'", 'computedTool', 'contains a non-string entry'],
      [AGENTS, '...OVERSIGHT_ALLOWED_TOOL_NAMES.map', '...otherPolicy.map', 'Template inventory observer failed'],
      [AGENTS, 'return grant([tool], allCards)', "return grant(['get_status'], allCards)", 'Template inventory observer failed'],
      [AGENTS, '    planner: {', '    [computedRole]: {', 'Template inventory observer failed'],
      [AGENTS, "'edit_card'", '...otherTools', 'Template inventory observer failed'],
      [
        'src/contracts/index.ts',
        "from './oversight-tool-policy.js'",
        "from './detached-policy.js'",
        'must reexport',
      ],
      [
        AGENTS,
        "from '../../contracts/index.js'",
        "from '../../contracts/oversight-tool-policy.js'",
        'must import',
      ],
    ])('rejects invalid owner/value %s: %s', (path, before, after, error) => {
      withFixture([...AGENT_SOURCES, DOC], (root) => {
        replaceChecked(root, path, before, after);
        expect(() => verifyAgentToolDocs({ projectRoot: root })).toThrow(error);
      });
  }, 15000);
});

describe('source-derived Config schema inventory', () => {
  it('discovers every current object occurrence', () => {
    const result = verifyConfigDocs({ projectRoot: process.cwd() });
    expect(result.ok).toBe(true);
    expect([...result.expected.keys()]).toEqual([
      'top-level',
      'agents.entry',
      'agents.entry.prompt',
      'oversight',
      'models',
      'models.routes.entry',
      'models.profiles.entry',
      'providers.entry',
      'providers.entry.capabilities',
      'providers.entry.capabilities.responsesReasoning',
      'providers.entry.modelCapabilities.entry',
      'providers.entry.modelCapabilities.entry.responsesReasoning',
      'providers.entry.accounts.entry',
      'providers.entry.accounts.entry.capabilities',
      'providers.entry.accounts.entry.capabilities.responsesReasoning',
      'server',
      'compaction',
      'compaction.summarizer_candidate',
      'card_types.entry',
      'card_types.entry.records.entry',
      'card_types.entry.records.entry.initialization',
      'card_types.entry.workflow',
      'card_types.entry.workflow.after_activation_commit',
      'card_types.entry.workflow.after_activation_commit.execution',
      'card_types.entry.workflow.after_activation_commit.execution.inputs.entry.variant1',
      'card_types.entry.workflow.after_activation_commit.execution.inputs.entry.variant2',
      'card_types.entry.workflow.entries',
      'card_types.entry.workflow.entries.BACKLOG',
      'card_types.entry.workflow.entries.BACKLOG.prompt',
      'card_types.entry.workflow.entries.CHANGED',
      'card_types.entry.workflow.entries.CHANGED.prompt',
      'card_types.entry.workflow.entries.BLOCKED',
      'card_types.entry.workflow.entries.BLOCKED.prompt',
      'card_types.entry.workflow.entries.STOPPED',
      'card_types.entry.workflow.entries.STOPPED.prompt',
      'card_types.entry.workflow.nodes.entry',
      'card_types.entry.workflow.nodes.entry.execution.variant1',
      'card_types.entry.workflow.nodes.entry.execution.variant1.prompt',
      'card_types.entry.workflow.nodes.entry.execution.variant1.correction_prompt',
      'card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant1',
      'card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant2',
      'card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant3',
      'card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant4',
      'card_types.entry.workflow.nodes.entry.execution.variant1.inputs.entry.variant1',
      'card_types.entry.workflow.nodes.entry.execution.variant1.inputs.entry.variant2',
      'card_types.entry.workflow.nodes.entry.execution.variant2',
      'card_types.entry.workflow.nodes.entry.execution.variant2.inputs.entry.variant1',
      'card_types.entry.workflow.nodes.entry.execution.variant2.inputs.entry.variant2',
      'card_types.entry.workflow.nodes.entry.record_prompts.item',
      'card_types.entry.workflow.nodes.entry.record_prompts.item.prompt',
      'card_types.entry.workflow.nodes.entry.records.entry',
      'card_types.entry.workflow.nodes.entry.descendant_context',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.target.variant1',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.target.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.target.variant2.promote.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.prompt',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.pending_notifications',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.pending_notifications.prompt',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant1.inputs.entry',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.target.variant1',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.target.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.target.variant2.promote.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.prompt',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.pending_notifications',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.pending_notifications.prompt',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.inputs.entry',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.when',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.target.variant1',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.target.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.target.variant2.promote.variant2',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.prompt',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.pending_notifications',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.pending_notifications.prompt',
      'card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.inputs.entry',
      'mcpServers.entry.variant1',
      'mcpServers.entry.variant1.policy',
      'mcpServers.entry.variant2',
      'mcpServers.entry.variant2.policy',
      'git_workflow.variant1',
      'git_workflow.variant2',
      'git_workflow.variant2.preservation',
      'git_workflow.variant2.correction',
      'git_workflow.variant2.correction.prompt',
      'git_workflow.variant2.correction.correction_prompt',
      'git_workflow.variant2.review_bindings.entry',
    ]);
    expect(result.expected.get('card_types.entry.records.entry')).toEqual([
      'bootstrap', 'format', 'initialization', 'schema',
    ]);
    expect(result.expected.get('card_types.entry.records.entry.initialization')).toEqual([
      'format_version', 'template',
    ]);
  });

  it('tracks nested map values through prefault and imported scalar chains', () => {
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(root, CONFIG, 'profiles: stringMap(namedIdentifierSchema, routingProfileSchema).prefault({})',
        'profiles: stringMap(namedIdentifierSchema, z.object({ nested: z.record(z.string(), z.object({ count: integerSchema.positive() })) })).prefault({})');
      const result = verifyConfigDocs({ projectRoot: root });
      const section = 'models.profiles.entry.nested.entry';
      expect(result.expected.get(section)).toEqual(['count']);
      expect(result.failures).toContainEqual(expect.objectContaining({ type: 'missing-config-section', section }));
    });
  });

  it.each([
    ['stringMap(routingProfileSchema)', 'Unsupported stringMap'],
    ['stringMap(z.string(), z.lazy(() => routingProfileSchema)).prefault({})', 'Unsupported reachable z.lazy'],
    ['z.record(routingProfileSchema)', 'Unsupported z.record'],
    ['stringMap(z.string(), routingProfileSchema).prefault()', 'Unsupported .prefault'],
    ['otherMap(z.string(), routingProfileSchema)', 'Unsupported reachable config schema call'],
  ])('rejects unsupported map or wrapper syntax: %s', (expression, error) => {
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(root, CONFIG, 'stringMap(namedIdentifierSchema, routingProfileSchema).prefault({})', expression);
      expect(() => verifyConfigDocs({ projectRoot: root })).toThrow(error);
    });
  });

  it('requires the declared stringMap owner', () => {
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(root, CONFIG, "from './string-map.js'", "from './other.js'");
      expect(() => verifyConfigDocs({ projectRoot: root })).toThrow('must import stringMap by name');
    });
  });

  it('requires complete documentation beneath optional nullable initializer wrappers', () => {
    withFixture([CONFIG, DOC], (root) => {
      rewrite(root, DOC, (source) => source.replace(/^\| `card_types.entry.records.entry.initialization` .*\n/m, ''));
      expect(failureTypes(verifyConfigDocs({ projectRoot: root }))).toContain(
        'missing-config-section',
      );
    });
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(root, DOC, '| `card_types.entry.records.entry.initialization` | `format_version,template`',
        '| `card_types.entry.records.entry.initialization` | `template`');
      expect(verifyConfigDocs({ projectRoot: root }).ok).toBe(false);
    });
    withFixture([CONFIG, DOC], (root) => {
      rewrite(root, CONFIG, (source) => {
        const matches = [...source.matchAll(/\btemplate\s*:\s*z\s*\.\s*string\s*\(\s*\)/g)];
        expect(matches).toHaveLength(1);
        return source.replace(matches[0][0], 'template: z.lazy(() => z.string())');
      });
      expect(() => verifyConfigDocs({ projectRoot: root })).toThrow('Unsupported reachable z.lazy');
    });
  });

  it('turns newly reachable objects into missing-row failures and fails closed for unsupported syntax', () => {
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(
        root,
        CONFIG,
        'export const saivageConfigSchema = z\n  .object({',
        'const futureSchema = z.object({ value: z.string() });\nexport const saivageConfigSchema = z.object({\n  futureNamed: futureSchema,',
      );
      expect(failureTypes(verifyConfigDocs({ projectRoot: root }))).toContain(
        'missing-config-section',
      );
    });
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(
        root,
        CONFIG,
        'export const saivageConfigSchema = z\n  .object({',
        'export const saivageConfigSchema = z.object({\n  future: z.lazy(() => z.string()),',
      );
      expect(() => verifyConfigDocs({ projectRoot: root })).toThrow('Unsupported reachable z.lazy');
    });
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(
        root,
        CONFIG,
        'export const saivageConfigSchema = z\n  .object({',
        'export const saivageConfigSchema = z.object({\n  future: unresolvedSchema,',
      );
      expect(() => verifyConfigDocs({ projectRoot: root })).toThrow(
        'Unable to resolve unresolvedSchema',
      );
    });
  });

  it('rejects missing, unexpected, duplicate, and malformed documentation rows', () => {
    withFixture([CONFIG, DOC], (root) => {
      rewrite(root, DOC, (source) => source.replace(/^\| `models` .*\n/m, ''));
      expect(failureTypes(verifyConfigDocs({ projectRoot: root }))).toContain(
        'missing-config-section',
      );
    });
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(
        root,
        DOC,
        '<!-- saivage:config-schema:end -->',
        '| `supervisor` | `` | `src/schemas/saivage-config.ts:1` |\n<!-- saivage:config-schema:end -->',
      );
      expect(failureTypes(verifyConfigDocs({ projectRoot: root }))).toContain(
        'unexpected-config-section',
      );
    });
    withFixture([CONFIG, DOC], (root) => {
      const row = readFileSync(join(root, DOC), 'utf8').match(/^\| `models` .*$/m)[0];
      replaceChecked(
        root,
        DOC,
        '<!-- saivage:config-schema:end -->',
        `${row}\n<!-- saivage:config-schema:end -->`,
      );
      expect(failureTypes(verifyConfigDocs({ projectRoot: root }))).toContain(
        'duplicate-config-section',
      );
    });
    withFixture([CONFIG, DOC], (root) => {
      replaceChecked(root, DOC, '| `models` | `equivalents', '| `models` | equivalents');
      expect(failureTypes(verifyConfigDocs({ projectRoot: root }))).toContain(
        'malformed-config-row',
      );
    });
  });
});
