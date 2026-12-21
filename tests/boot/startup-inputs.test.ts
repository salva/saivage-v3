import { installTypedPrompts } from '../helpers/system-template-config.js';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadEnvironment, resolveStartupProjectRoot } from '../../src/config/environment.js';
import { replaceConfigYaml } from '../../src/config/config-file.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';

const originalCwd = process.cwd();
const roots: string[] = [];

function rootWithConfig(host = 'config.example', port = 8123): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'saivage-start-inputs-')));
  roots.push(root);
  installTypedPrompts(root);
  replaceConfigYaml(join(root, '.saivage', 'saivage.yaml'), {
    ...structuredClone(TEST_SAIVAGE_CONFIG), server: { host, port },
  });
  return root;
}

afterEach(() => {
  jest.restoreAllMocks();
  process.chdir(originalCwd);
  while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe('typed startup input precedence', () => {
  const external = {analystMode:'external', analystMcpPort:'18090', analystMcpPrincipal:'test-client', analystMcpTools:'read'};
  it('resolves MCP host independently of CLI, environment and YAML operator host', async () => {
    const root = rootWithConfig('config.example');
    for (const [operator, env, expected] of [
      [{host:'0.0.0.0'}, {SAIVAGE_HOST:'env.example'}, '0.0.0.0'],
      [{}, {SAIVAGE_HOST:'env.example'}, 'env.example'],
      [{}, {}, 'config.example'],
    ] as const) {
      for (const analystMcpHost of [undefined, '192.0.2.7', '::1']) {
        await expect(loadEnvironment(root, {...external, ...operator, analystMcpHost}, {...env, SAIVAGE_ANALYST_MCP_TOKEN:'synthetic-mcp'}))
          .resolves.toMatchObject({server:{host:expected}, analyst:{host:analystMcpHost ?? '127.0.0.1', port:18090}});
      }
    }
  });
  it('rejects invalid MCP hosts and preserves independent credentials with and without operator auth', async () => {
    const root = rootWithConfig();
    for (const SAIVAGE_API_TOKEN of [undefined, 'synthetic-rest']) {
      const env = {SAIVAGE_API_TOKEN, SAIVAGE_ANALYST_MCP_TOKEN:'synthetic-mcp'};
      await expect(loadEnvironment(root, {...external, analystMcpHost:'192.0.2.7'}, env)).resolves.toMatchObject({analyst:{host:'192.0.2.7'}});
      await expect(loadEnvironment(root, external, {SAIVAGE_API_TOKEN})).rejects.toThrow('SAIVAGE_ANALYST_MCP_TOKEN');
      await expect(loadEnvironment(root, {...external, analystMcpHost:'0.0.0.0'}, env)).rejects.toThrow('External Analyst host');
    }
    await expect(loadEnvironment(root, external, {SAIVAGE_API_TOKEN:'synthetic-mcp', SAIVAGE_ANALYST_MCP_TOKEN:'synthetic-mcp'})).rejects.toThrow('credentials must be different');
  });
  it('pins both trial root and YAML despite conflicting inherited selectors and cwd', async () => {
    const trial = rootWithConfig('trial.example');
    const inherited = rootWithConfig('inherited.example');
    process.chdir(inherited);
    const options = { projectRoot: trial, createRuntime: false, config: join(trial, '.saivage', 'saivage.yaml') };
    const env = {
      SAIVAGE_PROJECT_ROOT: inherited, SAIVAGE_CONFIG: join(inherited, '.saivage', 'saivage.yaml'),
    };
    const selected = await loadEnvironment(resolveStartupProjectRoot(options, env), options, env);
    expect(selected.projectRoot).toBe(trial);
    expect(selected.server.host).toBe('trial.example');
  });
  it('retains immutable advisory warnings and empty substitutions without authority/environment console effects', async () => {
    const root = rootWithConfig();
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.providers.test!.apiKey = '${MISSING_STARTUP_VALUE}';
    replaceConfigYaml(join(root, '.saivage', 'saivage.yaml'), config);
    const diagnostics = jest.spyOn(console, 'error').mockImplementation(() => {});
    const environment = await loadEnvironment(root, {}, {});
    expect(environment.configWarnings).toEqual(["Environment variable 'MISSING_STARTUP_VALUE' is not set."]);
    expect(Object.isFrozen(environment.configWarnings)).toBe(true);
    expect(environment.config.providers.test!.apiKey).toBe('');
    expect(environment.configAuthority.loadEffective().warnings).toEqual(environment.configWarnings);
    expect(diagnostics).not.toHaveBeenCalled();
  });

  it('reports the fixed missing model route reason for the selected startup config', async () => {
    const root = rootWithConfig();
    const config = structuredClone(TEST_SAIVAGE_CONFIG);
    config.agents.analyst!.model_route = 'inert-startup-missing-route';
    replaceConfigYaml(join(root, '.saivage', 'saivage.yaml'), config);
    await expect(loadEnvironment(root, {}, {})).rejects.toMatchObject({
      name: 'EnvironmentLoadError',
      field: 'config',
      source: 'file',
      message: "Configuration validation failed: Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes.",
    });
  });

  it('selects project root as CLI, then environment, then cwd', () => {
    const cliRoot = rootWithConfig();
    const envRoot = rootWithConfig();
    const cwdRoot = rootWithConfig();
    process.chdir(cwdRoot);

    const env = { SAIVAGE_PROJECT_ROOT: envRoot };
    expect(resolveStartupProjectRoot({ projectRoot: cliRoot, createRuntime: false }, env)).toBe(cliRoot);
    expect(resolveStartupProjectRoot({ createRuntime: false }, env)).toBe(envRoot);
    expect(resolveStartupProjectRoot({ createRuntime: false }, {})).toBe(cwdRoot);
  });

  it('selects config as CLI, then environment, then the selected-root default', async () => {
    const root = rootWithConfig('default.example');
    const cliConfigRoot = rootWithConfig('cli-config.example');
    const envConfigRoot = rootWithConfig('env-config.example');
    const cliConfig = join(cliConfigRoot, '.saivage', 'saivage.yaml');
    const envConfig = join(envConfigRoot, '.saivage', 'saivage.yaml');

    await expect(loadEnvironment(root, { config: cliConfig }, { SAIVAGE_CONFIG: envConfig })).resolves.toMatchObject({ server: { host: 'cli-config.example' } });
    await expect(loadEnvironment(root, {}, { SAIVAGE_CONFIG: envConfig })).resolves.toMatchObject({ server: { host: 'env-config.example' } });
    await expect(loadEnvironment(root, {}, {})).resolves.toMatchObject({ server: { host: 'default.example' } });
    await expect(loadEnvironment(root, {}, { SAIVAGE_CONFIG: join(root, 'missing.yaml') })).rejects.toMatchObject({ field: 'config', source: 'file' });
  });

  it('selects host as CLI, then environment, then config', async () => {
    const root = rootWithConfig('config.example');
    await expect(loadEnvironment(root, { host: 'cli.example' }, { SAIVAGE_HOST: 'env.example' })).resolves.toMatchObject({ server: { host: 'cli.example' } });
    await expect(loadEnvironment(root, {}, { SAIVAGE_HOST: 'env.example' })).resolves.toMatchObject({ server: { host: 'env.example' } });
    await expect(loadEnvironment(root, {}, {})).resolves.toMatchObject({ server: { host: 'config.example' } });
  });

  it('selects port as CLI, then environment, then config and validates only the selected raw value', async () => {
    const root = rootWithConfig('config.example', 8123);
    await expect(loadEnvironment(root, { port: '0' }, { SAIVAGE_PORT: 'malformed' })).resolves.toMatchObject({ server: { port: 0 } });
    await expect(loadEnvironment(root, {}, { SAIVAGE_PORT: '8124' })).resolves.toMatchObject({ server: { port: 8124 } });
    await expect(loadEnvironment(root, {}, {})).resolves.toMatchObject({ server: { port: 8123 } });

    await expect(loadEnvironment(root, {}, { SAIVAGE_PORT: 'malformed' })).rejects.toMatchObject({ field: 'server.port', source: 'env' });
    await expect(loadEnvironment(root, { port: 'malformed' }, { SAIVAGE_PORT: '8124' })).rejects.toMatchObject({ field: 'server.port', source: 'cli' });
  });

  it('does not validate shadowed lower-priority root or config values', async () => {
    const root = rootWithConfig();
    const config = join(root, '.saivage', 'saivage.yaml');
    const env = {
      SAIVAGE_PROJECT_ROOT: join(root, 'missing-root'),
      SAIVAGE_CONFIG: join(root, 'missing-config.yaml'),
    };
    expect(resolveStartupProjectRoot({ projectRoot: root, createRuntime: false }, env)).toBe(root);
    expect(() => resolveStartupProjectRoot({ createRuntime: false }, env)).toThrow();
    await expect(loadEnvironment(root, { config }, env)).resolves.toMatchObject({ projectRoot: root });
  });

  it('uses the built-in host and port defaults when the selected config omits the server section', async () => {
    const root = rootWithConfig();
    const { server: _server, ...configWithoutServer } = structuredClone(TEST_SAIVAGE_CONFIG);
    replaceConfigYaml(join(root, '.saivage', 'saivage.yaml'), configWithoutServer);
    await expect(loadEnvironment(root, {}, {})).resolves.toMatchObject({ server: { host: '0.0.0.0', port: 8080 } });
  });

  it('keeps NODE_ENV, LOG_LEVEL, and SAIVAGE_API_TOKEN as independent environment-only inputs', async () => {
    const root = rootWithConfig();
    await expect(loadEnvironment(root, {}, {
      NODE_ENV: 'test', LOG_LEVEL: 'debug', SAIVAGE_API_TOKEN: 'startup-token',
    })).resolves.toMatchObject({ nodeEnv: 'test', server: { logLevel: 'debug' }, auth: { apiToken: 'startup-token' } });
  });

  it.each(['', '   '])('rejects a set-but-blank API token %#', async (apiToken) => {
    const root = rootWithConfig();
    await expect(loadEnvironment(root, {}, { SAIVAGE_API_TOKEN: apiToken })).rejects.toMatchObject({
      name: 'EnvironmentLoadError',
      field: 'auth.apiToken',
      expected: 'unset or a non-blank token without surrounding whitespace',
      received: 'blank',
      source: 'env',
    });
  });

  it('rejects an API token with surrounding whitespace without exposing it', async () => {
    const root = rootWithConfig();
    await expect(loadEnvironment(root, {}, { SAIVAGE_API_TOKEN: ' padded ' })).rejects.toMatchObject({
      name: 'EnvironmentLoadError',
      field: 'auth.apiToken',
      expected: 'token without leading or trailing whitespace',
      received: 'leading or trailing whitespace',
      source: 'env',
    });
  });

  it('uses only an absent token to select authentication-disabled mode', async () => {
    const root = rootWithConfig();
    await expect(loadEnvironment(root, {}, {})).resolves.toMatchObject({ auth: { apiToken: undefined } });
    await expect(loadEnvironment(root, {}, { SAIVAGE_API_TOKEN: 'verbatim-token' })).resolves.toMatchObject({
      auth: { apiToken: 'verbatim-token' },
    });
  });
});
