import { describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { outboundEffectiveSaivageConfigSchema } from '../../src/schemas/index.js';
import { show_config } from '../../src/tools/analyst-misc-tools.js';
import type { ToolContext } from '../../src/tools/analyst-tool-types.js';
import { createTestConfigAuthority } from '../helpers/project-config.js';
import { TEST_SAIVAGE_CONFIG } from '../helpers/test-saivage-config.js';

describe('show_config outbound projection', () => {
  it('returns only a safe failure instead of the invalid selected YAML', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-show-config-'));
    try {
      const configAuthority = createTestConfigAuthority(root);
      const source = 'providers: {test: {apiKey: inert-tool-value, apiKey: inert-tool-value}}\n';
      writeFileSync(configAuthority.path, source);
      const result = await show_config({ configAuthority } as ToolContext);
      expect(result).toEqual({
        kind: 'failed', error: expect.stringMatching(/^Configuration YAML syntax invalid at line 1, column \d+\.$/),
      });
      expect(JSON.stringify(result)).not.toContain('inert-tool-value');
      expect(readFileSync(configAuthority.path, 'utf8')).toBe(source);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('returns the shared safe effective config shape', async () => {
    const root = mkdtempSync(join(tmpdir(), 'saivage-show-config-'));
    try {
      const config = structuredClone(TEST_SAIVAGE_CONFIG);
      config.models.routes.analyst!.reasoning_effort = 'max';
      config.providers.test = {
        ...config.providers.test,
        apiKey: 'provider-secret',
        baseUrl: 'https://provider-user:provider-pass@provider.example.test/v1?token=secret#private',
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
      const result = await show_config({ configAuthority: createTestConfigAuthority(root, { config }) } as ToolContext);
      expect(result.kind).toBe('succeeded');
      if (result.kind !== 'succeeded' || typeof result.data !== 'object' || result.data === null || !('config' in result.data)) throw new Error('show_config returned no config');
      const projected = outboundEffectiveSaivageConfigSchema.parse(result.data.config);
      expect(projected.models.routes.analyst!.reasoning_effort).toBe('max');
      expect(projected.agents.reviewer!.project_descendant_delivery).toBe('on_demand');
      expect(JSON.stringify(projected)).not.toContain('baseUrl');
      expect(JSON.stringify(projected)).not.toContain('provider-user');
      expect(JSON.stringify(projected)).not.toContain('mcp-user');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
