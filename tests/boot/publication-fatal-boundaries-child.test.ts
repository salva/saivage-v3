import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { createProjectIdentity } from '../../src/persistence/project-identity.js';
import { appLogFile, globalAgentConversationVersionIndexFile, runtimeProcessLockFile } from '../../src/persistence/layout.js';
import { readAppLogEntries } from '../../src/persistence/app-log.js';
import { readRuntimeLockStatus } from '../../src/runtime/lock.js';

const roots: string[] = [];
const fixture = join(process.cwd(), 'tests', 'fixtures', 'publication-fatal-boundaries.ts');
const diagnostic = 'Fatal: PublicationOutcomeUnknownError; Saivage is halting because durable publication outcome is unknown.\n';
const childTimeoutMs = 30_000;
jest.setTimeout(childTimeoutMs + 5_000);
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

function child(mode: string, value?: string) {
  if (mode.startsWith('notice-')) return spawnSync(process.execPath, [
    '--import', 'tsx', 'tests/fixtures/notice-publication-fatal.ts', mode, value!,
  ], { encoding: 'utf8', timeout: childTimeoutMs });
  if (mode.startsWith('batch-')) return spawnSync(process.execPath, [
    '--import', 'tsx', 'tests/fixtures/tool-batch-fatal.ts', mode, value!,
  ], { encoding: 'utf8', timeout: childTimeoutMs });
  const selected = mode.startsWith('read-owned-') || mode === 'log-append-torn' || mode === 'external-analyst-receipt-publication' ? join(process.cwd(), 'tests', 'fixtures', 'growing-read-fatal-boundaries.ts') : fixture;
  return spawnSync(process.execPath, ['--import', 'tsx', selected, mode, ...(value ? [value] : [])], { cwd: process.cwd(), encoding: 'utf8', timeout: childTimeoutMs });
}

function diagnosticWithCause(message: string): string {
  return `${diagnostic.slice(0, -1)} Cause: ${message}\n`;
}

function expectFatalOwner(mode: string, expectedDiagnostic = diagnostic): void {
  const root = mkdtempSync(join(tmpdir(), `publication-${mode}-`)); roots.push(root);
  const marker = join(root, 'marker'); writeFileSync(marker, '');
  const result = child(mode, marker);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toBe(expectedDiagnostic);
  expect(readFileSync(marker, 'utf8')).toBe('entered');
}

describe('publication fatal owner boundaries', () => {
  it.each([
    ['notice-producer', 'enteredrename'],
    ['notice-consumer', 'enteredproviderrename'],
  ])('halts %s before response, handoff or further persistence', (mode, trace) => {
    const root = mkdtempSync(join(tmpdir(), 'notice-fatal-')); roots.push(root);
    const marker = join(root, 'marker');
    const result = child(mode, marker);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(diagnostic);
    expect(result.stdout).toBe('');
    expect(readFileSync(marker, 'utf8')).toBe(trace);
  });
  it.each([
    ['declaration', 'send declaration'],
    ['evidence', 'send declaration evidence'],
    ['middle', 'send declaration evidence enter first enter middle'],
    ['final', 'send declaration evidence enter first enter middle enter final'],
    ['recovery', 'recovery'],
  ])('halts batch-%s publication before any follow-up', (boundary, sequence) => {
    const root = mkdtempSync(join(tmpdir(), 'batch-fatal-')); roots.push(root);
    const marker = join(root, 'marker');
    const result = child(`batch-${boundary}`, marker);
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe(diagnosticWithCause(`batch-${boundary}`));
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(readFileSync(marker, 'utf8')).toBe(`${sequence} `);
  });
  it.each(['native-entry-blocked-head', 'native-source-head', 'native-parent-delivery-head', 'native-parent-delivery-ordinary'])('halts actual Supervisor %s without follow-up or parent continuation', mode => {
    // Deliberately preserved, including failed receipts; not part of roots cleanup.
    const root = mkdtempSync(join(tmpdir(), 'native-source-frontier-'));
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = spawnSync(process.execPath, ['--import', 'tsx', fixture, mode, marker], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 240000, killSignal: 'SIGKILL',
    });
    writeFileSync(join(root, 'receipt.json'), JSON.stringify({ status: result.status, signal: result.signal, error: String(result.error), stdout: result.stdout, stderr: result.stderr }));
    expect(result.error).toBeUndefined();
    const events = readFileSync(marker, 'utf8');
    if (mode === 'native-parent-delivery-ordinary') {
      expect(result.status).toBe(0); expect(events).toContain('ordinary-head-open-failed\n');
      expect(events).toMatch(/ordinary-held-no-replay\n$/); expect(events).not.toContain('FORBIDDEN');
      return;
    }
    expect(result.status).toBe(1); expect(result.stderr).toContain('Fatal: PublicationOutcomeUnknownError');
    if (mode === 'native-entry-blocked-head') {
      expect(result.stderr).toBe(diagnosticWithCause('Injected after actual native source head rename'));
      expect(events).toMatch(/^root:.*\nentry-blocked:project\nrenamed:.*\/card-head.json\n$/);
    } else expect(events).toContain(`source-selection:${mode === 'native-source-head' ? 'card-a' : 'project'}\n`);
    expect(events).toMatch(/renamed:.*\/card-head.json\n$/);
    expect(events).not.toContain('FORBIDDEN');
  }, 245000);
  it('halts receipt append uncertainty before HTTP response, SDK disposal, follow-up audit or cleanup', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-external-receipt-')); roots.push(root);
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = child('external-analyst-receipt-publication', marker);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnosticWithCause('external receipt append uncertain'));
    expect(readFileSync(marker, 'utf8')).toBe('entered\nreceipt-write\n');
    // Parent-only evidence: the child never inspects the uncertain publication.
    expect(readAppLogEntries(root, 'external_tool_call')).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ tool: 'settled', execution: 'executed', outcome: 'ok' }) }),
    ]);
  });
  it('halts external work before receipts, responses, ordinary failure handling or cleanup',()=>{
    const root=mkdtempSync(join(tmpdir(),'publication-external-'));roots.push(root);
    const marker=join(root,'marker');writeFileSync(marker,'');
    const result=child('external-analyst-publication',marker);
    expect(result.status).toBe(1);expect(result.stderr).toBe(diagnostic);
    expect(readFileSync(marker,'utf8')).toBe('entered\n');
    expect(existsSync(appLogFile(root))).toBe(false);
  });
  it('halts immediately on asynchronous external containment uncertainty without waiting for unrelated in-flight work',()=>{
    const root=mkdtempSync(join(tmpdir(),'publication-external-cleanup-'));roots.push(root);
    const marker=join(root,'marker');writeFileSync(marker,'');
    const result=child('external-analyst-cleanup-publication',marker);
    expect(result.status).toBe(1);expect(result.stderr).toBe(diagnostic);
    expect(readFileSync(marker,'utf8')).toBe('entered\nuncertain-containment\n');
    expect(existsSync(appLogFile(root))).toBe(false);
  });
  it.each(['action-node-publication', 'card-hook-publication'])('exits real %s raw ownership before cleanup or matching consumer acknowledgement', (mode) => {
    const root = mkdtempSync(join(tmpdir(), 'publication-action-')); roots.push(root);
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = child(mode, marker);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(mode === 'card-hook-publication' ? diagnosticWithCause('hook publication uncertain') : diagnostic);
    expect(readFileSync(marker, 'utf8')).toBe('entered\n');
  });
  it('exits synchronous bootstrap preparation publication before any later lease check, compaction, admission or settlement', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-bootstrap-preparation-')); roots.push(root);
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = child('llm-bootstrap-preparation', marker);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnostic);
    expect(readFileSync(marker, 'utf8')).toBe('lease-check\nsupplier\nrecord-read\npreparation-publication\n');
  });
  it.each(['read-owned-provider', 'read-owned-conversation', 'read-owned-log', 'log-append-torn'])('exits real REST %s ownership before response, diagnostic, or later effects', (mode) => {
    expectFatalOwner(mode, diagnosticWithCause('truncate uncertain'));
  });
  it.each(['card-node-task', 'card-node-task-late'])('exits raw CardProcess %s ownership even after wrapper cancellation without later effects', (mode) => {
    const root = mkdtempSync(join(tmpdir(), 'publication-card-task-')); roots.push(root);
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = child(mode, marker);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnostic);
    expect(readFileSync(marker, 'utf8')).toBe(mode === 'card-node-task' ? 'entered\n' : 'entered\nwrapper-cancelled\nstopped\n');
  });

  it('exits direct mutation without releasing the lifecycle lock', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-direct-mutation-')); roots.push(root);
    createProjectIdentity(root, 'Fatal boundary');
    const result = child('direct-mutation', root);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnostic);
    expect(existsSync(runtimeProcessLockFile(root))).toBe(true);
    expect(readRuntimeLockStatus(root).kind).toBe('dead');
    unlinkSync(runtimeProcessLockFile(root));
  });

  it('exits the REST chat owner at the real Fastify boundary before a response', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-websocket-')); roots.push(root);
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = child('rest-chat', marker);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnostic);
    expect(readFileSync(marker, 'utf8')).toBe('1');
  });

  it('exits nested ConversationLLMActor ownership before terminal settlement', () => {
    expectFatalOwner('llm-conversation');
  });

  it.each(['intermediate', 'terminal', 'summary', 'revoked'])('halts %s evidence uncertainty before any further owner action', stage => {
    const mode = `llm-evidence-${stage}`;
    expectFatalOwner(mode, diagnosticWithCause(mode));
  });

  it('delivers actual segment rename uncertainty through compactor to LLMActor before progress clear, index, hints, provider, or settlement', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-llm-segment-')); roots.push(root);
    const marker = join(root, 'marker'); writeFileSync(marker, '');
    const result = child('llm-segment-compaction', marker);
    expect(result.status).toBe(1); expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnosticWithCause('segment rename uncertain'));
    expect(readFileSync(marker, 'utf8')).toBe('enteredrename');
  });

  it('exits ProcessRunner chunk ownership before another chunk or terminal settlement', () => {
    expectFatalOwner('process-chunk', diagnosticWithCause('unknown transfer'));
  });

  it('exits process-placeholder replacement ownership before launch', () => {
    expectFatalOwner('process-placeholder', diagnosticWithCause('rename uncertain'));
  });

  it('exits work replacement ownership before tool success', () => {
    expectFatalOwner('work-replacement', diagnosticWithCause('rename uncertain'));
  });

  it('exits auth/provider projection replacement ownership before retry or projection', () => {
    expectFatalOwner('auth-projection');
  });

  it('exits ContractRuntime before logging or sending HTTP 500', () => {
    expectFatalOwner('contract-runtime');
  });

  it('exits Analyst project-context preparation before prompt, ingress, diagnostic, settlement, or transport effects', () => {
    const root = mkdtempSync(join(tmpdir(), 'publication-analyst-project-context-'));
    roots.push(root);
    const marker = join(root, 'marker');
    writeFileSync(marker, '');

    const result = child('analyst-project-context', marker);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(diagnostic);
    expect(readFileSync(marker, 'utf8')).toBe('');
    expect(existsSync(globalAgentConversationVersionIndexFile(root, 'analyst'))).toBe(true);
    expect(existsSync(appLogFile(root))).toBe(false);
    expect(readAppLogEntries(root)).toEqual([]);
  });

  it.each(['analyst-card', 'analyst-config', 'analyst-app-log'] as const)('exits Analyst REST ownership after %s publication without a response or follow-up', (mode) => {
    expectFatalOwner(mode);
  });
});
