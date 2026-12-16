import { afterEach, describe, expect, it } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EventQueryService } from '../../src/application/event-query-service.js';
import { createEventLog } from '../../src/observability/event-logger.js';
import { serializeGrowingEnvelope } from '../../src/persistence/growing-file.js';
import { appLogFile } from '../../src/persistence/layout.js';
import { OUTBOUND_IDENTITY, OUTBOUND_RAW_MARKER } from '../helpers/outbound-identity-fixtures.js';

const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('logged event outbound projection', () => {
  it('projects every event and actionable currentState variant before persistence and again on read', () => {
    const root = project();
    const log = createEventLog(root);
    const timestamp = '2026-07-22T10:00:00.000Z';

    const expectedDiagnostic = {
      id: 'tok_event', timestamp, kind: 'runtime_diagnostic',
      goal_id: 'card-token', phase: 'sk-phase', error_message: 'token=diagnostic-secret',
    };
    const expectedContract = {
      id: 'sk-contract-event', timestamp, kind: 'runtime_actionable_error',
      actionable_error: {
        code: 'contract_response_violation', message: 'Bearer contract-message-secret', acceptedValues: ['tok_accepted'],
        currentState: { operation: OUTBOUND_IDENTITY, statusCode: 500, failureCode: 'sk-failure' },
        nextAction: 'token=contract-action-secret', docsRef: 'sk-doc-ref', runId: 'tok_run', sessionId: 'sk-session',
      },
    };

    const diagnostic = log.appendEvent({ id: 'tok_event', timestamp, kind: 'runtime_diagnostic', goal_id: 'card-token', phase: 'sk-phase', error_message: 'token=diagnostic-secret' });
    const contract = log.appendEventPrepared(() => ({ id: 'sk-contract-event', timestamp, kind: 'runtime_actionable_error', actionable_error: {
      code: 'contract_response_violation', message: 'Bearer contract-message-secret', nextAction: 'token=contract-action-secret',
      acceptedValues: ['tok_accepted'], docsRef: 'sk-doc-ref', runId: 'tok_run', sessionId: 'sk-session',
      currentState: { failureCode: 'sk-failure', statusCode: 500, operation: OUTBOUND_IDENTITY },
    } }));
    expect(diagnostic).toStrictEqual(expectedDiagnostic);
    expect(contract).toStrictEqual(expectedContract);
    expect(readFileSync(appLogFile(root))).toEqual(Buffer.concat([
      serializeGrowingEnvelope([{ type: 'event', data: expectedDiagnostic }]),
      serializeGrowingEnvelope([{ type: 'event', data: expectedContract }]),
    ]));

    log.appendEvent({ id: 'sk-enum-event', timestamp, kind: 'runtime_actionable_error', actionable_error: {
      code: 'invalid_enum_value', message: 'token=enum-message-secret', nextAction: 'token=enum-action-secret',
      currentState: { field: OUTBOUND_IDENTITY, value: { token: OUTBOUND_RAW_MARKER, identity: 'sk-opaque' } },
    } });
    log.appendEvent({ id: 'tok_mcp_event', timestamp, kind: 'mcp_tool_invocation', server: 'ghu_server', tool: 'rt_tool', success: false, duration_ms: 12, error: 'password=mcp-secret' });

    const events = new EventQueryService(root).queryEvents().events;
    expect(events[0]).toMatchObject(expectedDiagnostic);
    expect(events[1]).toMatchObject(expectedContract);
    expect(events[2]).toMatchObject({ actionable_error: {
      currentState: { field: OUTBOUND_IDENTITY, value: { token: OUTBOUND_RAW_MARKER, identity: 'sk-opaque' } },
    } });
    expect(events[3]).toMatchObject({ server: 'ghu_server', tool: 'rt_tool', error: 'password=mcp-secret' });

    const bytes = readFileSync(appLogFile(root), 'utf8');
    expect(bytes).toContain(OUTBOUND_RAW_MARKER);
    for (const text of ['diagnostic-secret', 'contract-message-secret', 'contract-action-secret', 'enum-message-secret', 'enum-action-secret', 'sk-opaque', 'mcp-secret'])
      expect(bytes).toContain(text);
    for (const identity of [OUTBOUND_IDENTITY, 'sk-failure', 'ghu_server', 'rt_tool', 'sk-phase']) {
      expect(bytes).toContain(identity);
    }
  });

  it('rejects an invalid prepared timestamp before currentState classification or filesystem effects', () => {
    const root = project();
    let thrown: unknown;
    try {
      createEventLog(root).appendEventPrepared(() => ({
        id: 'event', timestamp: 'invalid', kind: 'runtime_actionable_error',
        actionable_error: { code: 'future_code', message: 'message', nextAction: 'next', currentState: { value: 'unknown' } },
      }));
    } catch (error) { thrown = error; }
    expect(thrown).toMatchObject({ name: 'ZodError', issues: [{ path: ['timestamp'] }] });
    expect(existsSync(join(root, '.saivage'))).toBe(false);
  });

  it('fails publication for a present currentState owned by no current actionable-error branch', () => {
    const root = project();
    let thrown: unknown;
    try {
      createEventLog(root).appendEvent({
        id: 'event', timestamp: '2026-07-22T10:00:00.000Z', kind: 'runtime_actionable_error',
        actionable_error: { code: 'future_code', message: 'message', nextAction: 'next', currentState: { value: 'unknown' } },
      });
    } catch (error) { thrown = error; }
    expect(thrown).toEqual(expect.objectContaining({ message: expect.stringMatching(/unclassified currentState/) }));
  });
});

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'saivage-event-redaction-'));
  roots.push(root);
  return root;
}
