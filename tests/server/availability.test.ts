import { describe, expect, it } from '@jest/globals';

import { ServerAvailabilitySchema } from '../../src/contracts/index.js';
import { buildServerAvailability } from '../../src/server/availability.js';

type ServerAvailabilityInputs = Parameters<typeof buildServerAvailability>[0];

describe('buildServerAvailability', () => {
  it('publishes a bounded normalized runtime failure diagnostic with paths masked', () => {
    const failure = new Error(`  runtime status failed\nat   /inert/private/location apiKey=ordinary-note ${'safe-detail-'.repeat(30)}  `);
    failure.name = 'RuntimeAvailabilityStatusReadFailure';
    const runtimeApplication = {
      runtimeApi: {
        getStatus: () => { throw failure; },
      },
    } as unknown as ServerAvailabilityInputs['runtimeApplication'];
    const mcpManager = {
      getStatus: () => [{ status: 'running' }],
    } as unknown as ServerAvailabilityInputs['mcpManager'];

    const availability = buildServerAvailability({ projectRoot: '/workspace/project', runtimeApplication, mcpManager }, 'operator');
    const parsed = ServerAvailabilitySchema.parse(availability);
    const runtime = parsed.components.runtime;

    expect(runtime).toMatchObject({
      state: 'degraded',
      source: 'runtime-application',
      diagnostic: { code: 'runtime-status-read-failed' },
    });
    const summary = runtime.diagnostic?.summary ?? '';
    expect(summary.startsWith('RuntimeAvailabilityStatusReadFailure: runtime status failed at [PATH_REDACTED] apiKey=ordinary-note')).toBe(true);
    expect(summary).not.toContain('/inert/private/location');
    expect(summary).not.toMatch(/\s{2,}|[\r\n]/);
    expect(summary).toBe(summary.trim());
    expect(summary.length).toBeLessThanOrEqual(180);
    expect(summary).toHaveLength(180);
    expect(summary.endsWith('...')).toBe(true);
    expect(parsed.components.mcp).toMatchObject({ state: 'available', source: 'mcp-manager' });
  });

  it('uses fixed readiness diagnostics and retains distinguishing operator detail for both observations', () => {
    const failure = new Error('runtime sample detail');
    failure.name = 'SampleRuntimeError';
    const inputs: ServerAvailabilityInputs = {
      projectRoot: '/workspace/project',
      runtimeApplication: {
        runtimeApi: { getStatus: () => { throw failure; } },
      } as unknown as ServerAvailabilityInputs['runtimeApplication'],
      mcpManager: {
        getStatus: () => { throw 'MCP sample detail'; },
      },
    };

    const readiness = ServerAvailabilitySchema.parse(buildServerAvailability(inputs, 'public-readiness'));
    expect(readiness.components).toEqual({
      api: { state: 'available', source: 'health-check', checkedAt: readiness.generatedAt },
      runtime: {
        state: 'degraded',
        source: 'runtime-application',
        checkedAt: readiness.generatedAt,
        diagnostic: { code: 'runtime-status-read-failed', summary: 'Runtime status read failed.' },
      },
      mcp: {
        state: 'unknown',
        source: 'mcp-manager',
        checkedAt: readiness.generatedAt,
        diagnostic: { code: 'mcp-status-read-failed', summary: 'MCP status read failed.' },
      },
    });

    const operator = ServerAvailabilitySchema.parse(buildServerAvailability(inputs, 'operator'));
    expect(operator.components.runtime.diagnostic).toEqual({
      code: 'runtime-status-read-failed',
      summary: 'SampleRuntimeError: runtime sample detail',
    });
    expect(operator.components.mcp.diagnostic).toEqual({
      code: 'mcp-status-read-failed',
      summary: 'Error: MCP sample detail',
    });
  });
});
