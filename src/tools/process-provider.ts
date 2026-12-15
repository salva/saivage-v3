import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  buildScopedPathUrl,
  parseScopedPathUrl,
  killProcessInputSchema,
  runCommandInputSchema,
  waitProcessInputSchema,
  toolFailed,
  toolSucceeded,
  throwIfPublicationOutcomeUnknown,
  validateProcessToolResult,
  type ProcessToolResult,
  type ToolActionOutcome,
} from '../contracts/index.js';
import { DEFAULT_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS } from '../runtime/runtime-api.js';
import type {
  ManagedProcessScope,
  ProcessCategory,
  ProcessRecord,
  ProcessRunner,
  ProcessWaitResult,
} from '../runtime/runtime-api.js';
import { cardPublicWorkRoot, cardReposWorkRoot, cardWorkRoot } from '../persistence/index.js';
import { parseScopedPathScheme, resolveContainedProjectPath } from '../workspace/index.js';
import {
  defineToolBinder,
  executedToolOutcome,
  executeToolAction,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
  type ToolBinder,
  type ToolProviderCleanupReason,
  type ToolExecutionResult,
} from './invocation.js';
import { utf8SafePreview } from './response-packer.js';

const PROCESS_OUTPUT_HEAD_MAX_BYTES = 2_048;
const PROCESS_ERROR_MAX_BYTES = 512;

export interface ProcessProviderContext {
  readonly projectRoot: string;
  readonly processRunner: ProcessRunner;
  readonly ownerId: string;
  readonly cardId?: string;
  readonly ownerKind: 'agent' | 'operator' | 'runtime';
  readonly directScope: ManagedProcessScope;
  readonly category: ProcessCategory;
}

function failureFromError(err: unknown, record?: ProcessRecord | null): ToolActionOutcome {
  if (record?.status === 'unavailable') {
    const e = record.evidence;
    const leader = e.leader_exit
      ? `exit=${e.leader_exit.exit_code}, signal=${e.leader_exit.signal}, at=${e.leader_exit.observed_at}`
      : 'not observed';
    err = new Error(
      `Process '${record.id}': cleanup/exit evidence unavailable. Operator service-level intervention required; no activation takeover. Leader exit: ${leader}. stdout=${e.stdout}, stderr=${e.stderr}. Group unverifiable: ${e.group_diagnostic}. stdout capture=${e.stdout_error ?? 'no error recorded'}; stderr capture=${e.stderr_error ?? 'no error recorded'}. Leader error: ${e.leader_error?.diagnostic ?? 'not observed'}.`,
    );
  }
  return toolFailed(
    utf8SafePreview(err instanceof Error ? err.message : String(err), PROCESS_ERROR_MAX_BYTES),
  );
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  return signal.aborted || err === signal.reason;
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  const reason = signal.reason;
  throw reason instanceof Error
    ? reason
    : new Error(typeof reason === 'string' ? reason : 'Tool invocation was interrupted.');
}

function waitForProcess(
  ctx: ProcessProviderContext,
  processId: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<ProcessWaitResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error('Tool invocation was interrupted.'),
      );
      return;
    }
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error('Tool invocation was interrupted.'),
      );
    };
    signal.addEventListener('abort', onAbort, { once: true });
    ctx.processRunner.wait(processId, timeoutMs).then(
      (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

function timeoutMs(value: number | undefined): number {
  if (value === undefined) return DEFAULT_COMMAND_TIMEOUT_MS;
  if (!Number.isInteger(value) || value < 0)
    throw new Error('timeout_ms must be a non-negative integer.');
  return Math.min(value, MAX_COMMAND_TIMEOUT_MS);
}

function scopedCwd(projectRoot: string, raw: string | undefined): string {
  if (!raw) return projectRoot;
  const scheme = parseScopedPathScheme(raw);
  if (scheme === 'project' || scheme === 'system') {
    const parsed = parseScopedPathUrl(raw, scheme);
    if (parsed.query !== null || parsed.hadFragment)
      throw new Error(`Invalid ${scheme} cwd '${raw}'.`);
    if (scheme === 'system') return resolve(`/${parsed.segments.join('/')}`);
    const resolved = resolveContainedProjectPath(projectRoot, parsed.segments.join('/') || '.');
    if (!resolved.safe)
      throw new Error(resolved.reason ?? 'cwd must resolve inside the project root.');
    return resolved.absolutePath;
  }
  if (scheme !== null) throw new Error(`Scoped URL scheme '${scheme}' is not supported for cwd.`);
  if (isAbsolute(raw)) return resolve(raw);
  const resolved = resolveContainedProjectPath(projectRoot, raw);
  if (!resolved.safe)
    throw new Error(resolved.reason ?? 'cwd must resolve inside the project root.');
  return resolved.absolutePath;
}

function prepareCardCommandEnv(projectRoot: string, cardId: string): NodeJS.ProcessEnv {
  const root = resolve(projectRoot);
  const work = cardWorkRoot(root, cardId);
  const publicRoot = cardPublicWorkRoot(root, cardId);
  const repos = cardReposWorkRoot(root, cardId);
  function ensureDirectory(path: string): void {
    const current = lstatSync(path, { throwIfNoEntry: false });
    if (!current) mkdirSync(path);
    else if (!current.isDirectory())
      throw new Error('Card command workspace requires ordinary directories.');
  }
  let current = root;
  for (const component of relative(root, work).split(sep)) {
    current = join(current, component);
    ensureDirectory(current);
  }
  ensureDirectory(publicRoot);
  ensureDirectory(repos);
  return {
    SAIVAGE_CARD_WORK_ROOT: work,
    SAIVAGE_CARD_PUBLIC_ROOT: publicRoot,
    SAIVAGE_CARD_REPOS_ROOT: repos,
    SAIVAGE_CARD_SHELL_ROOT: publicRoot,
  };
}

interface ProcessOutputCapture {
  readonly head: string;
  readonly complete: boolean;
  readonly rawBytes: number;
}

function firstThirtyLinesEnd(text: string): number {
  let newlineCount = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '\n') continue;
    newlineCount += 1;
    if (newlineCount === 30 && index + 1 < text.length) return index + 1;
  }
  return text.length;
}

function captureProcessOutput(path: string): ProcessOutputCapture {
  const raw = readFileSync(path);
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
  const decodedPrefix = decoder.decode(raw, { stream: true });
  const bufferedSuffix = decoder.decode();
  const head = utf8SafePreview(
    decodedPrefix.slice(0, firstThirtyLinesEnd(decodedPrefix)),
    PROCESS_OUTPUT_HEAD_MAX_BYTES,
  );
  return {
    head,
    complete: bufferedSuffix.length === 0 && head === decodedPrefix,
    rawBytes: raw.byteLength,
  };
}

function assertOwned(ctx: ProcessProviderContext, processId: string): ProcessRecord {
  const record = ctx.processRunner.get(processId);
  if (!record) throw new Error(`Unknown process '${processId}'.`);
  if (record.owner_id !== ctx.ownerId)
    throw new Error(`Process '${processId}' is not owned by this activation or session.`);
  return record;
}

function processResult(record: ProcessRecord): ProcessToolResult {
  if (record.status === 'unavailable')
    throw new Error(`Process '${record.id}' evidence unavailable; no successful command result.`);
  const logSegments = record.card_id
    ? ['cards', record.card_id, 'processes', record.id]
    : ['processes', record.id];
  const stdout = captureProcessOutput(record.stdout_path);
  const stderr = captureProcessOutput(record.stderr_path);
  return validateProcessToolResult({
    process_id: record.id,
    exit_code: record.exit_code ?? null,
    status: record.status,
    stdout: stdout.head,
    stderr: stderr.head,
    stdout_complete: stdout.complete,
    stderr_complete: stderr.complete,
    stdout_url: buildScopedPathUrl('work', [...logSegments, 'stdout.log']),
    stderr_url: buildScopedPathUrl('work', [...logSegments, 'stderr.log']),
    stdout_bytes: stdout.rawBytes,
    stderr_bytes: stderr.rawBytes,
  });
}

function cleanupReasonLabel(reason: ToolProviderCleanupReason): string {
  switch (reason.kind) {
    case 'activation_settled':
      return `activation settled: ${reason.status}`;
    case 'session_closed':
      return 'session closed';
    case 'runtime_shutdown':
      return 'runtime shutdown';
  }
}

const commandHelp =
  'Run Bash only within role, task and deployment authority. Normally keep permitted source work, builds and tests in the project. cwd defaults to its root. Relative paths and project:/// stay contained; absolute paths and system:/// select system locations. Scoped URLs parse first and reject queries/fragments; native names are literal. cwd changes neither process scope, project-owned captures nor workspace-tool write permissions. No sandbox or exclusive ownership.';
const cardCommandHelp =
  'After cwd admission, run_command ensures ordinary public and repos directories without clearing them. It sets absolute SAIVAGE_CARD_WORK_ROOT (.saivage/work/cards/<card-id>), SAIVAGE_CARD_PUBLIC_ROOT (its public child) and SAIVAGE_CARD_REPOS_ROOT (its repos child). SAIVAGE_CARD_SHELL_ROOT exactly equals SAIVAGE_CARD_PUBLIC_ROOT. These are run_command locators, not compiled shell.run setup; they change neither cwd, HOME, TMPDIR, caches nor permissions.\n\n' +
  'Use purpose-named public children for disposable copies, extraction, caches and intermediates; named repos children for private checkouts (no shared checkout or automatic handoff, not secret storage). Keep scratch out of the work root itself and reserved processes/ and tmp/ children. Keep .saivage state project-local. Reuse across commands and activations; no automatic completion or startup cleanup. Explicit work GC keeps directories but can reclaim eligible old unprotected files, including checkout files. Give current concrete references to needed files or purpose subtrees; whole work areas, shell syntax, history and card existence are not reliable protection. A checkout is not a backup.';
const globalCommandHelp =
  'Global launches supply no card workspace variables and create no card directories.';
const commandOwnershipHelp =
  'For justified external work such as clean installs, relocation or dependency isolation, use a purpose-named directory outside the checkout within existing authority. No work:/// address or automatic GC there. Preserve unrelated files, manage only task-owned resources and identify needed evidence and its location before disposing of owned artifacts. No authority for unrelated machine changes, global installs or destructive cleanup.';
const commandResultHelp =
  'For completion prefer a long appropriate timeout_ms (default 120000, maximum 600000); waiting ends early on completion and limits waiting, not command lifetime. Use wait=false only for purposeful live inspection or independent permitted work within existing ownership. For a still-running process collect its terminal result within the owning scope using wait_process if available, or kill_process if available and authorized to stop it. A timeout does not consume the process.\n\n' +
  'stdout and stderr have independently bounded text heads, completeness flags, raw byte counts and work:/// stdout_url/stderr_url references. Use complete heads directly; for partial streams or more context use the whole URL with admitted read or grep if available. Forming a terminal result consumes it and retires the ID from wait, kill and current listings. Scope closure also ends process access; output URLs remain independently readable while available and admitted.';

export const processToolBinders = (scope: 'card' | 'global'): readonly ToolBinder<ProcessProviderContext, any>[] =>
  Object.freeze(
    [
      defineToolBinder({
        name: 'run_command',
        description: [commandHelp, scope === 'card' ? cardCommandHelp : globalCommandHelp, commandOwnershipHelp, commandResultHelp].join('\n\n'),
        resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
        inputSchema: () => runCommandInputSchema,
        executor: async (ctx, args, signal, invocation): Promise<ToolExecutionResult<'none'>> => {
          let processId: string | undefined;
          try {
            throwIfAborted(signal);
            const cwd = scopedCwd(ctx.projectRoot, args.cwd);
            const env = ctx.cardId ? prepareCardCommandEnv(ctx.projectRoot, ctx.cardId) : undefined;
            const record = ctx.processRunner.spawn({
              command: args.command,
              directScope: ctx.directScope,
              category: ctx.category,
              cardId: ctx.cardId ?? null,
              ownerId: ctx.ownerId,
              agentSessionId: invocation?.kind === 'external' ? undefined : ctx.ownerId,
              cwd,
              ...(env ? { env } : {}),
              ownerKind: ctx.ownerKind,
            });
            processId = record.id;
            if (args.wait === false)
              return executedToolOutcome('none', toolSucceeded(processResult(record)));
            let knownTerminal = false;
            let waitFailure: unknown;
            let waitFailed = false;
            try {
              const pending = waitForProcess(
                ctx,
                record.id,
                timeoutMs(args.timeout_ms),
                signal,
              ).catch((error) => {
                waitFailure = error;
                waitFailed = true;
                throw error;
              });
              const result = await (invocation?.kind === 'llm'
                ? invocation.waits.waitProcess(record.id, pending)
                : pending);
              if (result.timedOut || result.record.status === 'running') {
                return executedToolOutcome('none', toolSucceeded(processResult(result.record)));
              }
              knownTerminal = true;
              try {
                return executedToolOutcome('none', toolSucceeded(processResult(result.record)));
              } finally {
                ctx.processRunner.retireSettled(record.id, ctx.directScope);
              }
            } catch (err) {
              throwIfPublicationOutcomeUnknown(err);
              if (knownTerminal) throw err;
              if (ctx.processRunner.get(record.id)?.status === 'unavailable') throw err;
              if (!isAbortError(err, signal) && waitFailed && err === waitFailure) {
                const terminal = ctx.processRunner.get(record.id);
                if (terminal && terminal.status !== 'running' && terminal.status !== 'unavailable') {
                  ctx.processRunner.retireSettled(record.id, ctx.directScope);
                  throw err;
                }
              }
              let finalRecord: ProcessRecord | null;
              try {
                finalRecord = await ctx.processRunner.kill(record.id, {
                  directScope: ctx.directScope,
                  category: ctx.category,
                  reason: 'tool invocation interrupted',
                });
              } catch (killError) {
                throwIfPublicationOutcomeUnknown(killError);
                const terminal = ctx.processRunner.get(record.id);
                if (terminal && terminal.status !== 'running' && terminal.status !== 'unavailable')
                  ctx.processRunner.retireSettled(record.id, ctx.directScope);
                throw killError;
              }
              if (!finalRecord) throw new Error(`Unknown process '${record.id}'.`);
              if (isAbortError(err, signal)) {
                try {
                  return executedToolOutcome('none', toolSucceeded(processResult(finalRecord)));
                } finally {
                  ctx.processRunner.retireSettled(record.id, ctx.directScope);
                }
              }
              ctx.processRunner.retireSettled(record.id, ctx.directScope);
              throw err;
            }
          } catch (err) {
            throwIfPublicationOutcomeUnknown(err);
            if (isAbortError(err, signal)) throw err;
            return executedToolOutcome(
              'none',
              failureFromError(err, processId ? ctx.processRunner.get(processId) : null),
            );
          }
        },
      }),
      defineToolBinder({
        name: 'wait_process',
        description:
          'Wait for a process owned by this activation or session. When only completion is actionable, prefer a long appropriate supported timeout_ms (default 120000 ms, maximum 600000 ms); it returns early on completion and limits waiting, not command lifetime. Choose a shorter or zero wait for a concrete progress/safety decision, live-output inspection, or genuinely independent permitted work within existing file/resource ownership—not repeated unchanged checks or shell sleeps. Collect the actual terminal result. Results include independently bounded stdout/stderr text heads, complete/partial flags, raw byte counts, and durable work:/// stdout_url/stderr_url references. Use a complete inline head directly; read or grep its returned URL when the stream is partial or when more artifact context is needed. A terminal result or terminal capture error is consumed by this call and retires the process ID after result formation; returned output URLs remain independently readable while available. Use timeout_ms=0 for non-blocking inspection; a running inspection or timed-out wait does not consume or retire the process.',
        resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
        inputSchema: () => waitProcessInputSchema,
        executor: async (ctx, args, signal, invocation): Promise<ToolExecutionResult<'none'>> => {
          let owned = false;
          try {
            throwIfAborted(signal);
            const current = assertOwned(ctx, args.process_id);
            owned = true;
            if (args.timeout_ms === 0 && current.status === 'running') {
              return executedToolOutcome('none', toolSucceeded(processResult(current)));
            }
            let terminalFailure: unknown;
            let terminalFailed = false;
            const pending = waitForProcess(
              ctx,
              args.process_id,
              timeoutMs(args.timeout_ms),
              signal,
            ).catch((error) => {
              terminalFailure = error;
              terminalFailed = true;
              throw error;
            });
            let result: ProcessWaitResult;
            try {
              result = await (invocation?.kind === 'llm'
                ? invocation.waits.waitProcess(args.process_id, pending)
                : pending);
            } catch (error) {
              throwIfPublicationOutcomeUnknown(error);
              if (terminalFailed && error === terminalFailure)
                ctx.processRunner.retireSettled(args.process_id, ctx.directScope);
              throw error;
            }
            if (result.timedOut || result.record.status === 'running') {
              return executedToolOutcome('none', toolSucceeded(processResult(result.record)));
            }
            try {
              return executedToolOutcome('none', toolSucceeded(processResult(result.record)));
            } finally {
              ctx.processRunner.retireSettled(args.process_id, ctx.directScope);
            }
          } catch (err) {
            throwIfPublicationOutcomeUnknown(err);
            if (isAbortError(err, signal)) throw err;
            return executedToolOutcome(
              'none',
              failureFromError(err, owned ? ctx.processRunner.get(args.process_id) : null),
            );
          }
        },
      }),
      defineToolBinder({
        name: 'kill_process',
        description:
          'Signal a process owned by this activation or session and consume its confirmed terminal result. Results include independently bounded stdout/stderr text heads, complete/partial flags, raw byte counts, and durable work:/// stdout_url/stderr_url references. Use a complete inline head directly; read or grep its returned URL when the stream is partial or when more artifact context is needed. After result formation the process ID is retired from wait, kill, and current-process listing, while returned output URLs remain independently readable while available.',
        resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
        inputSchema: () => killProcessInputSchema,
        executor: (ctx, args) =>
          executeToolAction('none', async () => {
            let owned = false;
            try {
              assertOwned(ctx, args.process_id);
              owned = true;
              let record: ProcessRecord | null;
              try {
                record = await ctx.processRunner.kill(args.process_id, {
                  directScope: ctx.directScope,
                  category: ctx.category,
                  reason: 'tool kill_process',
                });
              } catch (error) {
                throwIfPublicationOutcomeUnknown(error);
                const terminal = ctx.processRunner.get(args.process_id);
                if (terminal && terminal.status !== 'running' && terminal.status !== 'unavailable')
                  ctx.processRunner.retireSettled(args.process_id, ctx.directScope);
                throw error;
              }
              if (!record) throw new Error(`Unknown process '${args.process_id}'.`);
              try {
                return toolSucceeded(processResult(record));
              } finally {
                ctx.processRunner.retireSettled(args.process_id, ctx.directScope);
              }
            } catch (err) {
              throwIfPublicationOutcomeUnknown(err);
              return failureFromError(err, owned ? ctx.processRunner.get(args.process_id) : null);
            }
          }),
      }),
    ],
  );

export async function cleanupProcessProvider(
  ctx: ProcessProviderContext,
  reason: ToolProviderCleanupReason,
): Promise<void> {
  const label = cleanupReasonLabel(reason);
  const report = await ctx.processRunner.closeAndTerminateDirectScope({
    directScope: ctx.directScope,
    category: ctx.category,
    reason: label,
  });
  if (report.failed.length > 0)
    throw new Error(
      report.failed
        .map((failure) => `${failure.groupId}: ${failure.state}: ${failure.diagnostic}`)
        .join('; '),
    );
}
