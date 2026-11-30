import type { McpStatusProvider } from '../mcp/manager-api.js';
import { MCP_OPERATOR_CALLER } from '../mcp/manager-api.js';
import type { RuntimeApplication } from '../application/index.js';
import { redactOperatorErrorMessage } from '../workspace/index.js';
import type { ServerAvailability } from '../contracts/index.js';

interface ServerAvailabilityInputs {
  projectRoot: string;
  runtimeApplication: RuntimeApplication;
  mcpManager: McpStatusProvider;
}

export type ServerAvailabilityAudience = 'public-readiness' | 'operator';

function nowIso(): string {
  return new Date().toISOString();
}

function boundedSummary(error: unknown, projectRoot: string): string {
  const name = error instanceof Error ? error.name : 'Error';
  const rawMessage = error instanceof Error ? error.message : String(error);
  const redacted = boundedValue(rawMessage, projectRoot, 180);
  const summary = `${name}: ${redacted}`.replace(/\s+/g, ' ').trim();
  return summary.length > 180 ? `${summary.slice(0, 177)}...` : summary;
}

function boundedValue(value: string, projectRoot: string, limit = 240): string {
  return redactOperatorErrorMessage(value, projectRoot).slice(0, limit).replace(/\s+/g, ' ').trim();
}

function diagnostic(code: string, error: unknown, projectRoot: string) {
  return {
    code,
    summary: boundedSummary(error, projectRoot),
  };
}

export function buildServerAvailability(
  inputs: ServerAvailabilityInputs,
  audience: ServerAvailabilityAudience,
): ServerAvailability {
  const generatedAt = nowIso();
  const checkedAt = generatedAt;

  const api = {
    state: 'available' as const,
    source: 'health-check' as const,
    checkedAt,
  };

  let runtime: ServerAvailability['components']['runtime'];
  try {
    inputs.runtimeApplication.runtimeApi.getStatus();
    runtime = { state: 'available', source: 'runtime-application', checkedAt };
  } catch (error) {
    runtime = {
      state: 'degraded',
      source: 'runtime-application',
      checkedAt,
      diagnostic:
        audience === 'public-readiness'
          ? { code: 'runtime-status-read-failed', summary: 'Runtime status read failed.' }
          : diagnostic('runtime-status-read-failed', error, inputs.projectRoot),
    };
  }

  let mcp: ServerAvailability['components']['mcp'];
  try {
    const statuses = inputs.mcpManager.getStatus(MCP_OPERATOR_CALLER);
    const hasRunning = statuses.some((status) => status.status === 'running');
    const hasConfigured = statuses.length > 0;
    mcp = hasRunning
      ? { state: 'available', source: 'mcp-manager', checkedAt }
      : hasConfigured
        ? { state: 'degraded', source: 'mcp-manager', checkedAt }
        : {
            state: 'idle',
            source: 'mcp-manager',
            checkedAt,
            diagnostic: { code: 'mcp-manager-empty', summary: 'No MCP servers configured.' },
          };
  } catch (error) {
    mcp = {
      state: 'unknown',
      source: 'mcp-manager',
      checkedAt,
      diagnostic:
        audience === 'public-readiness'
          ? { code: 'mcp-status-read-failed', summary: 'MCP status read failed.' }
          : diagnostic('mcp-status-read-failed', error, inputs.projectRoot),
    };
  }

  return {
    generatedAt,
    components: { api, runtime, mcp },
  };
}
