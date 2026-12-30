import type { z } from 'zod';
import {
  applyProjectPatch,
  editProject,
  globProject,
  grepProject,
  readProject,
  readWorkspaceImageSource,
  resolveWorkspaceUrl,
  WorkspaceToolInputError,
  writeProject,
  type WorkspaceMutationOutcome,
} from './project-file-tools.js';
import {
  applyPatchInputSchema,
  editWorkspaceInputSchema,
  globWorkspaceInputSchema,
  grepWorkspaceInputSchema,
  readWorkspaceInputSchema,
  resolveWorkspaceUrlInputSchema,
  writeWorkspaceInputSchema,
  toolFailed,
  toolSucceeded,
  viewImageInputSchema,
  MAX_IMAGE_SOURCE_BYTES,
  throwIfPublicationOutcomeUnknown,
  type ToolActionOutcome,
} from '../contracts/index.js';
import {
  defineToolBinder,
  executeToolAction,
  executedToolOutcome,
  isExpectedToolInputFailure,
  OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
  type ToolBinder,
  type ToolExecutionResult,
} from './invocation.js';
import { boundedToolError } from './response-packer.js';
import type { AgentName } from '../schemas/index.js';
import type { CardService } from '../cards/store-api.js';
import type { CardAgentRecordMutationPort } from '../application/index.js';
import type { CardNotification } from '../schemas/index.js';
import type { NotifyCardResult } from '../runtime/runtime-api.js';
import type { ToolContext as AnalystToolContext } from './analyst-tool-types.js';
import { runAuditedAnalystTool } from '../agents/tool-api.js';
import { normalizeWorkspaceImage } from './image-decode.js';
import { ImageInputError } from './image-input-error.js';
import { toolRecordSucceeded } from '../contracts/index.js';

export interface WorkspaceProviderContext {
  readonly authority?: import('./direct-object-authority.js').DirectObjectAuthority;
  readonly recordMutations?: CardAgentRecordMutationPort;
  readonly assertGlobalSourceWrite?: (absolutePath: string) => void;
  readonly projectRoot: string;
  readonly cardId?: string;
  readonly agentName: AgentName;
  readonly store?: CardService;
  readonly notifyCard?: (cardId: string, notification: CardNotification) => NotifyCardResult;
  readonly onRecordWritten?: (name: string) => void;
}
type WorkspaceContentProviderContext = WorkspaceProviderContext & {
  readonly selectedConfigPath: string;
};
type AnalystWorkspaceContext = AnalystToolContext & { readonly selectedConfigPath: string };

function failureFromError(err: unknown): ToolActionOutcome {
  return toolFailed(boundedToolError(err instanceof Error ? err.message : String(err)));
}

function isExpectedWorkspaceFailure(err: unknown): boolean {
  if (err instanceof WorkspaceToolInputError || isExpectedToolInputFailure(err)) return true;
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as NodeJS.ErrnoException).code
      : undefined;
  return (
    code === 'ENOENT' ||
    code === 'ENOTDIR' ||
    code === 'EISDIR' ||
    code === 'EACCES' ||
    code === 'EPERM'
  );
}

async function runWorkspaceTool(action: () => Promise<unknown>): Promise<ToolActionOutcome> {
  try {
    return toolSucceeded(await action());
  } catch (err) {
    throwIfPublicationOutcomeUnknown(err);
    if (!isExpectedWorkspaceFailure(err)) throw err;
    return failureFromError(err);
  }
}

async function runWorkspaceRead(
  ctx: WorkspaceContentProviderContext,
  args: Parameters<typeof readProject>[1],
): Promise<ToolActionOutcome> {
  try {
    const result = await readProject(ctx, args);
    return toolRecordSucceeded(result.data, 'read', result.record_observations);
  } catch (err) {
    throwIfPublicationOutcomeUnknown(err);
    if (!isExpectedWorkspaceFailure(err)) throw err;
    return failureFromError(err);
  }
}

async function runWorkspaceMutation(
  action: () => Promise<WorkspaceMutationOutcome>,
): Promise<ToolActionOutcome> {
  try {
    const outcome = await action();
    return outcome.kind === 'applied'
      ? 'record_observations' in outcome && outcome.record_observations
        ? toolRecordSucceeded(outcome.data, 'mutation', outcome.record_observations)
        : toolSucceeded(outcome.data)
      : toolFailed(outcome.error, outcome.data);
  } catch (err) {
    throwIfPublicationOutcomeUnknown(err);
    if (!isExpectedWorkspaceFailure(err)) throw err;
    return failureFromError(err);
  }
}

const collectionHelp =
  'Pages are {total,position,returned,next,items}. Oversized items can span pages, including the terminal page, as JsonSlice {content_hex,utf8_bytes,offset_bytes,next_offset_bytes,total_bytes}. Decode lowercase hex, join bytes per item in offset order, then UTF-8 decode and JSON-parse. Continue by page next, never a fragment endpoint; null ends the collection. Keep the query and input stable; calls are fresh, not snapshots. Restart on change.';
const addressHelp =
  'Within this tool’s grants, use logical records by scope and name, or workspace paths. Native names are literal: relative to the project (no parent segments) or absolute, even outside it. project:/// stays contained; system:/// starts at filesystem root. Escape filesystem URL segments once; no query or fragment. Protected sources and generic .saivage paths are blocked by name and resolved identity. work:/// is read-only evidence.';
const tmpHelp =
  'Named agents with workspace access can use tmp:///<cardId>/<path> for text without card binding. Even complete .saivage/work/cards/<id>/tmp/… displays are not reusable paths. Continue with the original tmp URL. Use the known file URL or append independently known exact child segments, encoded once, to the scoped directory; never reconstruct from displays or guess.';
const cardAddressHelp =
  'Cardwork requires an active named agent bound to its own card and workspace access. For your card or a peer here use cardwork:///<cardId>/public or cardwork:///<cardId>/repos, no trailing slash; append /<path> under public or /<checkout> and optional /<path> under repos. Use uppercase UTF-8 percent escapes outside URI unreserved characters per segment. No symlinks in any component, including the root.';
const globalAddressHelp = 'No cardwork:/// access: focus or a target ID supplies no caller card.';
const addressReuseHelp =
  'Reuse only whole admitted addresses, not entry names, previews or fragments.';
const readHelp =
  'Read text, list a directory or inspect metadata. For effective current content use record:///<name>?card=<cardId>; append &v=N for accepted version N. List declared records at record:///<cardId>.\n\n' +
  'Ordinary file content excludes binary files and files over 10 MiB, even for ranges. Selected configuration and reserved publication-shaped files refuse raw reads through aliases too; that rule alone permits metadata_only and listings. Explicit ordinary build/dependency files are readable; listings skip dependency/build/cache and .git entries. No .saivage-search-ignore policy applies.\n\n' +
  'Start without position for file or record content, metadata_only (scalars and sliced path, even for directories), or listings. Continue plaintext TextSlice {content,utf8_bytes,offset_bytes,next_offset_bytes} with the same address and mode, copying next_offset_bytes exactly into position {kind:"text",byte_offset:next_offset_bytes}. Restart if the source changes. Stop content at next_offset_bytes == total_bytes. Metadata paths have no path total: ignore size and total_bytes; continue until a successful empty slice. At or past EOF the offset clamps to EOF. Every successful slice before EOF advances. A start inside a UTF-8 character fails; use a returned boundary or restart. If response_bytes cannot fit the result envelope or the next whole character, the call fails even if an empty slice would fit before EOF. On budget failure increase response_bytes within limits or report the read unresolved.\n\n' +
  'For entries or records pages copy next into position adding kind:"collection". Listing item_index is zero-based; item_byte_offset is a UTF-8 boundary in the complete outbound-projected canonical JSON item.\n\n' +
  'For an ordinary auto/text file only, not metadata, select position {kind:"lines",start_line,end_line} around a grep hit’s line using the complete admitted file address. Endpoints are inclusive 1-based positive safe integers, end_line >= start_line. Omit position.page initially. In {path,lines}, lines.total counts existing lines in the interval; item_index starts at zero there, but {line,text} uses absolute line numbers. Starting past EOF gives an empty terminal page. Copy non-null lines.next unchanged into position.page with the same input path and endpoints.';
const searchHelp =
  'Each call rescans all eligible candidates depth-first in string order, counts exact matches and packs a contiguous max_results window within response_bytes (default 32768). No result artifact. Copy matches.next unchanged into position. record:///<cardId> searches effective current declared records only, returning record URLs. work:/// covers supported process, stash and work paths. Native results: project-relative inside the project, absolute outside.\n\n' +
  'Recursion skips dependency/build/cache and .git directories and never follows encountered directory links. Explicit link roots resolve where allowed. Only project:/// and native directory searches resolving inside the project apply .saivage-search-ignore: literal project-root-relative exclusions, no Git inference. Invalid or refused policy sources fail the search, including selected configuration or reserved publication-shaped file aliases. Explicit files, external native and system:/// searches bypass that policy. Never hide required source, evidence or failed checks.';
const globHelp =
  'Find file names, not content. Match pattern against names relative to directory or displayed paths. Raw-content restrictions alone do not exclude names.';
const cardGlobHelp =
  'For cardwork put the exact URL in directory and wildcards only in the relative pattern. Discovery skips all symlinks.';
const grepHelp =
  'Search text, including large files, with a JavaScript regex in pattern. Use an exact file or directory path (default project root); include is a filename glob. After include filtering, a direct file match refuses protected raw content (selected configuration or reserved publication-shaped files, including aliases). Recursion omits those files without reading them, not directories.\n\n' +
  'Hits are {path,line,preview}. Only the first 2000 characters per line are searched; content_truncated flags unsearched suffixes, not preview clipping (500 characters) or page completion. With read access, use a whole admitted ordinary text file address and the hit line for a lines range.';
const cardGrepHelp =
  'For cardwork use the exact URL in path and a relative glob in include. Discovery skips all symlinks. A complete canonical cardwork hit path can be reused subject to read admission.';
const recordMutationHelp =
  'For records use record:///<name>?card=<cardId> within the same granted scope and name pattern; &v=N is read-only. Self writes leave drafts; eligible inactive nonself writes directly accept and conflict with an open draft.';
const analystMutationHelp =
  'Use admitted project-relative, project:/// or system:/// files with workspace access, not tmp:///, cardwork:/// or read-only work:///. For records match granted scope and name together and use current record:///<name>?card=<cardId>, never &v=N. Analyst changes directly accept; an open workflow draft conflicts.';

type GlobalWorkspaceContext =
  | AnalystWorkspaceContext
  | Readonly<{
      projectRoot: string;
      selectedConfigPath: string;
      agentName: AgentName;
      store: CardService;
      authority?: import('./direct-object-authority.js').DirectObjectAuthority;
    }>;
const analystWorkspace = (ctx: GlobalWorkspaceContext): WorkspaceContentProviderContext =>
  'actor' in ctx
    ? {
        projectRoot: ctx.projectRoot,
        selectedConfigPath: ctx.selectedConfigPath,
        authority: ctx.authority,
        agentName: ctx.policyAgentName,
        store: ctx.store,
        notifyCard: ctx.runtime.notifyCard,
        assertGlobalSourceWrite: ctx.assertGlobalSourceWrite,
      }
    : {
        projectRoot: ctx.projectRoot,
        selectedConfigPath: ctx.selectedConfigPath,
        agentName: ctx.agentName,
        store: ctx.store,
        authority: ctx.authority,
      };

const observational = (action: () => Promise<ToolActionOutcome>) =>
  executeToolAction('observational_query', action);
const operational = (action: () => Promise<ToolActionOutcome>) => executeToolAction('none', action);

const imageHelp =
  'With workspace access, inspect one explicitly named non-secret PNG/JPEG at a contained project path, project:/// or work:/// URL.';
const cardImageHelp =
  'For tmp:///<cardId>/<path> you must also be an active named agent bound to your own card; the valid target card ID may be another card’s. cardwork:/// is not an image address.';
const globalImageHelp = 'Global image inspection accepts neither tmp:/// nor cardwork:///.';
const imageResultHelp =
  'After address and grant checks, a reserved publication-shaped name is refused before filesystem access, even if missing or a directory. Resolved reserved file names, selected configuration and other protected sources are refused before loading pixels. Send only safe images, never credential or configuration screens. Returns normalized PNG: internal calls retain an immutable conversation selection; external calls receive PNG bytes without an internal transcript. Default longest side 1600; max_dimension integer 1..16384 or original overrides local resizing only. Orientation precedes aspect-preserving reduction; no upscaling or source edits. Provider detail is omitted (auto); original does not force provider-original pixels. Source <=32 MiB/40 million pixels, single frame; selected PNG <=16 MiB. For illegible text use a larger override or admitted focused screenshot; do not infer unreadable text.';
const primaryObservationPolicy = Object.freeze({
  ...OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  settledAudience: 'primary_and_summarizer' as const,
});
async function viewImage(
  ctx: WorkspaceContentProviderContext,
  args: { path: string; max_dimension?: number | 'original' },
  signal: AbortSignal,
): Promise<ToolExecutionResult<'observational_query'>> {
  signal.throwIfAborted();
  let source: ReturnType<typeof readWorkspaceImageSource>;
  try {
    source = readWorkspaceImageSource(ctx, args.path, MAX_IMAGE_SOURCE_BYTES);
  } catch (error) {
    if (!isExpectedWorkspaceFailure(error)) throw error;
    return executedToolOutcome('observational_query', failureFromError(error));
  }
  let selected: Awaited<ReturnType<typeof normalizeWorkspaceImage>>;
  try {
    selected = await normalizeWorkspaceImage(source.bytes, source.sourcePath, args.max_dimension);
  } catch (error) {
    if (!(error instanceof ImageInputError)) throw error;
    signal.throwIfAborted();
    return executedToolOutcome('observational_query', failureFromError(error));
  }
  signal.throwIfAborted();
  return {
    ...executedToolOutcome('observational_query', toolSucceeded(selected.data)),
    producedContent: {
      projectRoot: ctx.projectRoot,
      blocks: [
        {
          type: 'image',
          bytes: selected.bytes,
          dimensions: selected.data.sent_dimensions,
        },
      ],
    },
  };
}

function auditedWorkspaceMutation<P extends { path: string }>(
  ctx: AnalystToolContext,
  args: P,
  action: 'workspace.write' | 'workspace.edit',
  mutate: () => Promise<WorkspaceMutationOutcome>,
  signal?: AbortSignal,
) {
  return runAuditedAnalystTool(
    ctx,
    args,
    {
      action,
      safety_class: 'low',
      target_kind: null,
      getTargetId: (input) => input.path,
      lifecycle: { kind: 'runtime_cancellation' },
      mutate: async () => {
        const outcome = await runWorkspaceMutation(mutate);
        return outcome.kind === 'succeeded'
          ? { kind: 'returned', success: true, data: outcome.data }
          : { kind: 'returned', success: false, error: outcome.error, data: outcome.data };
      },
    },
    signal,
  );
}

function filesystemObservation(name: 'read' | 'grep' | 'glob', args: unknown): boolean {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return false;
  const path = (args as Record<string, unknown>)[name === 'glob' ? 'directory' : 'path'];
  if (path === undefined) return name === 'grep';
  if (typeof path !== 'string' || !path || path.trim() !== path) return false;
  return (
    !/^[a-z][a-z0-9+.-]*:/iu.test(path) || /^(project|system|tmp|work|cardwork):\/\/\//u.test(path)
  );
}

export const workspaceToolBinders: readonly ToolBinder<WorkspaceContentProviderContext, any>[] =
  Object.freeze([
    defineToolBinder({
      name: 'resolve_workspace_url',
      description: `Resolve one exact workspace URL for an existing ordinary file or directory. Pass only {url: string}. Use project:///, work:/// (read-only evidence), or system:/// for a root or a path below it; tmp:///<cardId>/<suffix> requires a card ID and a nonempty suffix. For your card or a peer in the same project, use a canonical cardwork:///<cardId>/public or cardwork:///<cardId>/repos URL, optionally followed by a path below public or a checkout name and optional path below repos. For cardwork, encode each segment in UTF-8 with uppercase percent escapes for bytes outside the URI unreserved set (for example, * becomes %2A), keeping / between segments. Use whole URLs without queries or fragments. Native paths and other schemes are rejected; record:/// and card:/// are logical addresses with no filesystem path here. On success, data is {kind:"file",path,directory} or {kind:"directory",path}. The strings are complete absolute native paths; a file's directory is its parent for context only. This tool does not read contents, list directories, or create anything. Failure returns no partial path. For an independently authorized Bash command, treat each returned path as literal data: single-quote it as one argument, closing the quote, emitting a backslash-escaped apostrophe, and reopening the quote for each embedded apostrophe. The tool supplies no shell escaping and grants no later access or write authority; the target may no longer exist when used.`,
      resultPolicyTemplate: primaryObservationPolicy,
      inputSchema: () => resolveWorkspaceUrlInputSchema,
      executor: async (ctx, args) => {
        try {
          return executedToolOutcome(
            'observational_query',
            toolSucceeded(resolveWorkspaceUrl(ctx, args)),
          );
        } catch (error) {
          if (!(error instanceof WorkspaceToolInputError) && !isExpectedToolInputFailure(error))
            throw error;
          return executedToolOutcome('observational_query', failureFromError(error));
        }
      },
    }),
    defineToolBinder({
      name: 'view_image',
      description: [imageHelp, cardImageHelp, imageResultHelp].join(' '),
      resultPolicyTemplate: primaryObservationPolicy,
      inputSchema: () => viewImageInputSchema,
      executor: (ctx, args, signal) => viewImage(ctx, args, signal),
    }),
    defineToolBinder({
      name: 'read',
      concurrentRead: (args) => filesystemObservation('read', args),
      description: [
        readHelp,
        addressHelp,
        tmpHelp,
        cardAddressHelp,
        addressReuseHelp,
        collectionHelp,
      ].join('\n\n'),
      resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
      inputSchema: () => readWorkspaceInputSchema,
      executor: (ctx, args) => observational(() => runWorkspaceRead(ctx, args)),
    }),
    defineToolBinder({
      name: 'write',
      description: `Create or replace an admitted project, record, system, tmp or cardwork file within selected direct-object grants. For card work use an exact canonical cardwork:///<cardId>/public/<path> or cardwork:///<cardId>/repos/<checkout>/<path> URL, or tmp:///<cardId>/<path> with a valid target card ID. These addresses require an active named caller bound to its own card and the selected workspace grant; the target can be your card or another card in the same project. An own-card public or tmp write can establish your work root. A peer public or tmp write requires an existing ordinary target work root and can create missing area and nested parents below it. A repos write requires an existing ordinary named checkout, even on your own card. Reuse the whole target URL from a successful cardwork write, not a preview or slice. work:/// is read-only evidence. ${recordMutationHelp}`,
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => writeWorkspaceInputSchema,
      executor: (ctx, args) =>
        operational(() => runWorkspaceMutation(() => writeProject(ctx, args))),
    }),
    defineToolBinder({
      name: 'edit',
      description: `Replace exact text in an existing admitted project, record, system, tmp or cardwork file within selected direct-object grants. Editing requires reading existing content; selected configuration and reserved publication-shaped files are refused before that read, including through admitted aliases. For card work use an exact canonical cardwork:///<cardId>/public/<path> or cardwork:///<cardId>/repos/<checkout>/<path> URL, or tmp:///<cardId>/<path> with a valid target card ID. These addresses require an active named caller bound to its own card and the selected workspace grant; the target can be your card or another card in the same project. Use an existing ordinary target work root for public or tmp, and an existing ordinary named checkout for repos. Reuse the whole path URL from a successful cardwork edit, not a preview or slice. work:/// is read-only evidence. ${recordMutationHelp}`,
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => editWorkspaceInputSchema,
      executor: (ctx, args) =>
        operational(() => runWorkspaceMutation(() => editProject(ctx, args))),
    }),
    defineToolBinder({
      name: 'glob',
      concurrentRead: (args) => filesystemObservation('glob', args),
      description: [
        globHelp,
        cardGlobHelp,
        addressHelp,
        tmpHelp,
        cardAddressHelp,
        addressReuseHelp,
        searchHelp,
        collectionHelp,
      ].join('\n\n'),
      resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
      inputSchema: () => globWorkspaceInputSchema,
      executor: (ctx, args) => observational(() => runWorkspaceTool(() => globProject(ctx, args))),
    }),
    defineToolBinder({
      name: 'grep',
      concurrentRead: (args) => filesystemObservation('grep', args),
      description: [
        grepHelp,
        cardGrepHelp,
        addressHelp,
        tmpHelp,
        cardAddressHelp,
        addressReuseHelp,
        searchHelp,
        collectionHelp,
      ].join('\n\n'),
      resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
      inputSchema: () => grepWorkspaceInputSchema,
      executor: (ctx, args) => observational(() => runWorkspaceTool(() => grepProject(ctx, args))),
    }),
  ]);
export const patchToolBinders: readonly ToolBinder<WorkspaceProviderContext, any>[] = Object.freeze(
  [
    defineToolBinder({
      name: 'apply_patch',
      description:
        'Apply a text-only unified diff. Patch paths are project-relative only; scoped URL paths such as work:/// are rejected in diff headers.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => applyPatchInputSchema,
      executor: (ctx, args) =>
        operational(() => runWorkspaceTool(() => applyProjectPatch(ctx, args))),
    }),
  ],
);
const globalReadBinder = defineToolBinder<
  z.output<typeof readWorkspaceInputSchema>,
  GlobalWorkspaceContext
>({
  name: 'read',
  concurrentRead: (args) => filesystemObservation('read', args),
  description: [
    readHelp,
    addressHelp,
    tmpHelp,
    globalAddressHelp,
    addressReuseHelp,
    collectionHelp,
  ].join('\n\n'),
  resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  inputSchema: () => readWorkspaceInputSchema,
  executor: (ctx, args) => observational(() => runWorkspaceRead(analystWorkspace(ctx), args)),
});
const globalImageBinder = defineToolBinder<
  z.output<typeof viewImageInputSchema>,
  GlobalWorkspaceContext
>({
  name: 'view_image',
  description: [imageHelp, globalImageHelp, imageResultHelp].join(' '),
  resultPolicyTemplate: primaryObservationPolicy,
  inputSchema: () => viewImageInputSchema,
  executor: (ctx, args, signal) => viewImage(analystWorkspace(ctx), args, signal),
});
const globalGlobBinder = defineToolBinder<
  z.output<typeof globWorkspaceInputSchema>,
  GlobalWorkspaceContext
>({
  name: 'glob',
  concurrentRead: (args) => filesystemObservation('glob', args),
  description: [
    globHelp,
    addressHelp,
    tmpHelp,
    globalAddressHelp,
    addressReuseHelp,
    searchHelp,
    collectionHelp,
  ].join('\n\n'),
  resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  inputSchema: () => globWorkspaceInputSchema,
  executor: (ctx, args) =>
    observational(() => runWorkspaceTool(() => globProject(analystWorkspace(ctx), args))),
});
const globalGrepBinder = defineToolBinder<
  z.output<typeof grepWorkspaceInputSchema>,
  GlobalWorkspaceContext
>({
  name: 'grep',
  concurrentRead: (args) => filesystemObservation('grep', args),
  description: [
    grepHelp,
    addressHelp,
    tmpHelp,
    globalAddressHelp,
    addressReuseHelp,
    searchHelp,
    collectionHelp,
  ].join('\n\n'),
  resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  inputSchema: () => grepWorkspaceInputSchema,
  executor: (ctx, args) =>
    observational(() => runWorkspaceTool(() => grepProject(analystWorkspace(ctx), args))),
});
export const globalWorkspaceObservationToolBinders: readonly ToolBinder<
  GlobalWorkspaceContext,
  any
>[] = Object.freeze([globalReadBinder, globalImageBinder, globalGlobBinder, globalGrepBinder]);
const analystWorkspaceMutationToolBinders: readonly ToolBinder<AnalystWorkspaceContext, any>[] =
  Object.freeze([
    defineToolBinder({
      name: 'write',
      description: `Create or replace a file or record. ${analystMutationHelp}`,
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => writeWorkspaceInputSchema,
      executor: (ctx, args, signal) =>
        args.path.startsWith('record:///')
          ? runAuditedAnalystTool(
              ctx,
              args,
              {
                action: 'record.write',
                safety_class: 'low',
                target_kind: 'card',
                getTargetId: (input) => input.path,
                lifecycle: { kind: 'intervention_ready', timing: 'immediate_before_mutation' },
                mutate: (_prepared, input, mutation) =>
                  mutation.services.recordMutations.write(input.path, input.content),
              },
              signal,
            )
          : auditedWorkspaceMutation(
              ctx,
              args,
              'workspace.write',
              () => writeProject(analystWorkspace(ctx), args),
              signal,
            ),
    }),
    defineToolBinder({
      name: 'edit',
      description: `Replace exact text in an existing file or record. Editing reads existing content; selected configuration and reserved publication-shaped files are refused before that read, including through admitted aliases. ${analystMutationHelp}`,
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => editWorkspaceInputSchema,
      executor: (ctx, args, signal) =>
        args.path.startsWith('record:///')
          ? runAuditedAnalystTool(
              ctx,
              args,
              {
                action: 'record.edit',
                safety_class: 'low',
                target_kind: 'card',
                getTargetId: (input) => input.path,
                lifecycle: { kind: 'intervention_ready', timing: 'immediate_before_mutation' },
                mutate: (_prepared, input, mutation) =>
                  mutation.services.recordMutations.edit(
                    input.path,
                    input.old_string,
                    input.new_string,
                    input.replace_all === true,
                  ),
              },
              signal,
            )
          : auditedWorkspaceMutation(
              ctx,
              args,
              'workspace.edit',
              () => editProject(analystWorkspace(ctx), args),
              signal,
            ),
    }),
  ]);
export const analystWorkspaceToolBinders: readonly ToolBinder<AnalystWorkspaceContext, any>[] =
  Object.freeze([
    globalReadBinder,
    globalImageBinder,
    ...analystWorkspaceMutationToolBinders,
    globalGlobBinder,
    globalGrepBinder,
  ]);
export const analystPatchToolBinders: readonly ToolBinder<AnalystToolContext, any>[] =
  Object.freeze([
    defineToolBinder({
      name: 'apply_patch',
      description: 'Apply a text-only unified diff.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => applyPatchInputSchema,
      executor: (ctx, args) =>
        operational(() =>
          runWorkspaceTool(() =>
            applyProjectPatch(
              {
                projectRoot: ctx.projectRoot,
                authority: ctx.authority,
                agentName: ctx.policyAgentName,
                assertGlobalSourceWrite: ctx.assertGlobalSourceWrite,
              },
              args,
            ),
          ),
        ),
    }),
  ]);
