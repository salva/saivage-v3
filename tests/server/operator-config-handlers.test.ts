import { describe, expect, it, jest } from '@jest/globals';
import { configOperatorApiContracts, ConfigGetResponseSchema } from '../../src/contracts/operator-api-config.js';
import { buildConfigOperatorContractHandlers } from '../../src/server/routes/operator-config-handlers.js';
import { recordControlAction } from '../../src/persistence/control-action-audit.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { createEventLog } from '../../src/observability/index.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { ContractRuntime } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';

describe('config.get outbound projection', () => {
  it('fails closed on selected YAML syntax without exposing the faulty line', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-config-handler-'));
    const fastify = Fastify({ logger: false });
    try {
      const configAuthority = createTestConfigAuthority(root);
      const source = 'providers: {test: {apiKey: inert-rest-value, apiKey: inert-rest-value}}\n';
      writeFileSync(configAuthority.path, source);
      const handler = buildConfigOperatorContractHandlers({
        projectRoot: root,
        configAuthority,
        providerRoutingReadModelProvider: () => { throw new Error('providers.list is not under test'); },
      })['config.get'];
      expect(() => handler({} as never)).toThrow(/^Configuration YAML syntax invalid at line 1, column \d+\.$/);
      new ContractRuntime({
        authPolicy: new AuthPolicy({ apiToken: 'inert-config-route-test' }),
        eventLogger: createEventLog(root),
        fatalPort: testApplicationFatalPort,
      }).mount(fastify, { 'config.get': configOperatorApiContracts['config.get'] }, { 'config.get': handler });
      const response = await fastify.inject({
        method: 'GET', url: '/api/config', headers: { authorization: 'Bearer inert-config-route-test' },
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ error: 'InternalServerError', message: 'Internal server error' });
      expect(response.body).not.toContain('inert-rest-value');
      expect(readFileSync(configAuthority.path, 'utf8')).toBe(source);
    } finally {
      await fastify.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports only missing names and omits selected env values without console side effects', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-config-warning-'));
    const diagnostics = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const config = structuredClone(TEST_SAIVAGE_CONFIG);
      config.models.routes.planner!.reasoning_effort = 'xhigh';
      config.providers.test!.apiKey = '${SYNTHETIC_VALUE}${MISSING_VALUE}${ghp_SyntheticWarningName123}${github_pat_SyntheticWarningName123}${AKIA1234567890ABCDEF}';
      const handlers = buildConfigOperatorContractHandlers({
        projectRoot: root,
        configAuthority: createTestConfigAuthority(root, {
          config, environment: { SYNTHETIC_VALUE: 'distinctive-synthetic-rest-env-value' },
        }),
        providerRoutingReadModelProvider: () => { throw new Error('providers.list is not under test'); },
      });
      const response = handlers['config.get']({} as never);
      if (response instanceof Promise) throw new Error('config.get unexpectedly returned a Promise');
      const parsed = ConfigGetResponseSchema.parse(response.body);
      expect(parsed.config.agents.reviewer!.project_descendant_delivery).toBe('on_demand');
      expect(parsed.config.models.routes.planner!.reasoning_effort).toBe('xhigh');
      Object.assign(parsed.config.models.routes.planner!, { reasoning_effort: 'minimal' });
      expect(ConfigGetResponseSchema.safeParse(parsed).success).toBe(false);
      expect(parsed.warnings).toEqual([
        "Environment variable 'MISSING_VALUE' is not set.",
        "Environment variable 'ghp_SyntheticWarningName123' is not set.",
        "Environment variable 'github_pat_SyntheticWarningName123' is not set.",
        "Environment variable 'AKIA1234567890ABCDEF' is not set.",
      ]);
      const outbound = JSON.stringify(parsed);
      expect(outbound).not.toContain('distinctive-synthetic-rest-env-value');
      expect(diagnostics).not.toHaveBeenCalled();
    } finally {
      diagnostics.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns an object accepted by the public contract without endpoint credentials', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-config-handler-'));
    try {
      const config = structuredClone(TEST_SAIVAGE_CONFIG);
      config.providers = {
        test: {
          ...config.providers.test,
          apiKey: 'provider-secret',
          baseUrl: 'https://provider-user:provider-pass@provider.example.test/v1?token=secret#private',
        },
      };
      config.mcpServers = {
        remote: {
          format_version: 1, policy: { controllerCardId: 'project', exposure: 'subtree' },
          transport: 'streamable-http',
          url: 'https://mcp-user:mcp-pass@mcp.example.test/rpc?token=secret#private',
          disabled: false,
          autostart: true,
        },
      };
      const handlers = buildConfigOperatorContractHandlers({
        projectRoot: root,
        configAuthority: createTestConfigAuthority(root, { config }),
        providerRoutingReadModelProvider: () => { throw new Error('providers.list is not under test'); },
      });

      const response = handlers['config.get']({} as never);
      if (response instanceof Promise) throw new Error('config.get unexpectedly returned a Promise');
      const parsed = ConfigGetResponseSchema.parse(response.body);
      expect(JSON.stringify(parsed)).not.toContain('baseUrl');
      expect(JSON.stringify(parsed)).not.toContain('provider-user');
      expect(JSON.stringify(parsed)).not.toContain('mcp-user');
      expect(parsed.config.mcpServers?.remote).toEqual(expect.objectContaining({ url: 'https://%5BREDACTED%5D:%5BREDACTED%5D@mcp.example.test/rpc?[REDACTED]' }));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('controlActions.list projection', () => {
  it('forwards card_id and since narrowing to the shared projection', () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-control-actions-handler-'));
    try {
      for (const entry of [
        { id: 'planner-retained', actor: 'planner' as const, target_id: 'card-a', created_at: '2026-01-01T00:00:00.000Z' },
        { id: 'analyst-before', actor: 'analyst' as const, target_id: 'card-a', created_at: '2026-01-02T00:00:00.000Z' },
        { id: 'analyst-match', actor: 'analyst' as const, target_id: 'card-a', created_at: '2026-01-03T00:00:00.000Z' },
        { id: 'analyst-other-card', actor: 'analyst' as const, target_id: 'card-b', created_at: '2026-01-04T00:00:00.000Z' },
      ]) recordControlAction(root, () => ({ ...entry, surface: 'rest', action: 'card.inspect', target_kind: 'card', params_summary: '', outcome: 'ok', outcome_summary: '' }));
      const handlers = buildConfigOperatorContractHandlers({
        projectRoot: root,
        configAuthority: createTestConfigAuthority(root),
        providerRoutingReadModelProvider: () => { throw new Error('providers.list is not under test'); },
      });

      const response = handlers['controlActions.list']({
        contract: configOperatorApiContracts['controlActions.list'],
        params: undefined,
        query: { card_id: 'card-a', since: '2026-01-03T00:00:00.000Z' },
        body: undefined,
        request: {} as never,
        reply: { raw: { once: () => undefined, removeListener: () => undefined }, header: () => undefined,
          createStream: () => { throw new Error('JSON route has no stream'); } },
      });
      if (response instanceof Promise) throw new Error('controlActions.list unexpectedly returned a Promise');
      expect(response.body).toEqual({ control_actions: [expect.objectContaining({ id: 'analyst-match' })], total: 1 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
