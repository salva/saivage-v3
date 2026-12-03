import { describe, expect, it } from 'vitest';
import type { DebugErrorRecord, ProcessView } from '../api/types';
import { projectErrorRecord, selectErrorsBySource, selectRuntimeStatusLabel, selectSortedProcesses } from '../stores/debug-read-model';

const timestamp = '2026-01-01T00:00:00.000Z';
const diagnostic = { id: 'event-diagnostic', kind: 'runtime_diagnostic', timestamp, card_id: 'card-a', goal_id: 'project', phase: 'execute', error_message: 'token=ordinary-debug-canary' } as const satisfies DebugErrorRecord;
const actionable = { id: 'event-actionable', kind: 'runtime_actionable_error', timestamp, actionable_error: { code: 'invalid_enum_value', message: 'Invalid mode', nextAction: '  Inspect `mode`.\nCompare the recorded value.  ', cardId: 'card-a', currentState: { field: 'mode', value: { projected: ['example'] } } } } as const satisfies DebugErrorRecord;
const mcpFailure = { id: 'event-mcp', kind: 'mcp_tool_invocation', timestamp, server: 'tools', tool: 'inspect', success: false, duration_ms: 10, error: 'tool failed' } as const satisfies DebugErrorRecord;

function process(overrides: Partial<ProcessView>): ProcessView {
  return { id: overrides.id ?? 'p', status: 'exited', evidence: { group: 'absent', group_diagnostic: null, leader_exit: null, leader_error: null, stdout: 'eof', stderr: 'eof', stdout_error: null, stderr_error: null }, started_at: timestamp, ended_at: null, exit_code: null, timed_out: false, owner_kind: 'agent', owner_id: 'agent-1', session_id: null, card_id: 'card-a', command: 'echo ok', cwd: null, logs: { stdout: null, stderr: null }, ...overrides };
}

describe('debug-read-model', () => {
  it('projects each strict durable error event directly', () => {
    const projected = [diagnostic, actionable, mcpFailure].map(projectErrorRecord);
    expect(projected[0]).toMatchObject({ id: diagnostic.id, source: 'card-a', type: 'execute', severity: 'error' });
    expect(projected[0]!.message).toBe(diagnostic.error_message);
    expect(projected[0]).not.toHaveProperty('recordedNextAction');
    expect(JSON.parse(projected[0]!.details!)).toEqual({
      card_id: 'card-a', goal_id: 'project', phase: 'execute', error_message: diagnostic.error_message,
    });
    expect(projected[1]).toEqual({
      id: actionable.id,
      source: 'card-a',
      type: 'runtime_actionable_error',
      severity: 'error',
      message: 'Invalid mode',
      recordedNextAction: actionable.actionable_error.nextAction,
      details: JSON.stringify({ actionable_error: actionable.actionable_error }, null, 2),
      timestamp,
    });
    expect(projected[2]).toMatchObject({ source: 'mcp:tools', message: 'tool failed', type: 'mcp_tool_invocation' });
    expect(projected[2]).not.toHaveProperty('recordedNextAction');
    expect(selectErrorsBySource(projected).get('card-a')).toEqual(projected.slice(0, 2));
  });

  it('projects process ordering', () => {
    expect(selectSortedProcesses([process({ id: 'old', status: 'exited' }), process({ id: 'run', status: 'running' })]).map((entry) => entry.id)).toEqual(['run', 'old']);
  });

  it('capitalizes loaded-aware runtime status', () => {
    expect(selectRuntimeStatusLabel(false, null)).toBe('Unknown');
    expect(selectRuntimeStatusLabel(true, null)).toBe('Stopped');
  });

  it('labels lifecycle from the accepted runtime.status snapshot', () => {
    const snapshot = { runtime: 'paused' as const, currentCardId: null, started_at: timestamp, restart_server_available: false, pid: 1, actorRuntime: { pauseMode: 'idle' as const, cards: [] }, oversight: null as never, serverAvailability: null as never };
    expect(selectRuntimeStatusLabel(true, snapshot)).toBe('Paused');
  });
});
