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
  'Collection pages are {total,position,returned,next,items}. Copy a non-null page next exactly into position with the same query and stable input; offsets are decoded UTF-8 byte boundaries in the complete outbound-projected canonical JSON item. An oversized item is a JsonSlice {content_hex,utf8_bytes,offset_bytes,next_offset_bytes,total_bytes} with lowercase-hex content_hex: hex-decode it, concatenate decoded bytes by item/offset, UTF-8 decode, then JSON-parse. Do not use a final slice end as a position independently.';
const readAddressHelp =
  "Native relative paths default to the project root; native absolute paths may name admitted files outside it. Protected source and namespace restrictions apply to direct paths and to resolved targets where links are allowed. project:/// stays contained. Use record:///, tmp:///, read-only work:/// evidence or system:/// according to its resource contract, rather than generic .saivage paths. For text reads and searches, tmp:/// requires a named agent and the selected workspace grant, not a card binding. To use cardwork, you must be an active named agent bound to your own card with this tool's selected workspace grant. Use canonical cardwork:///<cardId>/public/<path> or cardwork:///<cardId>/repos/<checkout>/<path> for your own or another card's work in the same project. For an area root use cardwork:///<cardId>/public or cardwork:///<cardId>/repos without a trailing slash. Cardwork rejects symlinks in every component, including the named root. Encode each segment as UTF-8 with uppercase percent escapes outside the URI unreserved set (for example, ? as %3F and * as %2A), with no query or fragment. Reuse whole addresses, not entry names or result fragments.";
const readDescription = `Read a file or directory with a byte-bounded response. ${readAddressHelp}

To read around a grep hit in an admitted ordinary text file, reuse the hit's whole path as path and use its line number to choose position {kind:"lines",start_line,end_line}. Both endpoints are required, inclusive, 1-based positive safe integers; end_line must be at least start_line. Use auto or text mode. Line ranges do not apply to records, directory listings, or metadata_only.

Omit position.page on the first call. The result is {path,lines}; lines.total counts existing lines in the selected interval, not the whole file. Whole items are {line,text} with absolute source line numbers. A range starting past EOF returns an empty terminal page. For a non-null lines.next, copy it unchanged into position.page and keep the same path and endpoints. Its item_index is zero-based within the selected interval, not a source line number. Stop when lines.next is null.

File and record text outside line-range mode, and metadata_only path slices even for directories, use plaintext UTF-8 TextSlice {content,utf8_bytes,offset_bytes,next_offset_bytes}. To continue a text slice, use position {kind:"text",byte_offset} with byte_offset set to next_offset_bytes. Directory and record:/// listings return collection pages {total,position,returned,next,items}, as does lines. To continue a listing, copy item_index and item_byte_offset from non-null next unchanged into the request position and add kind:"collection".

For either collection, item_byte_offset addresses UTF-8 bytes in the complete outbound-projected canonical JSON item, not raw file bytes, line text alone, or hex characters. An oversized item is a JsonSlice {content_hex,utf8_bytes,offset_bytes,next_offset_bytes,total_bytes}: hex-decode content_hex, concatenate decoded bytes by item and offset, then UTF-8 decode and JSON-parse the complete item. A terminal page can contain the last fragment of an item. Use the page's next, not a slice endpoint, to continue. Continue over stable input: each call observes current input, not a snapshot. If the input changes, request a fresh selection rather than joining old and new slices.

Raw file content is refused for the selected configuration and reserved publication-shaped file names, including through admitted aliases. This content rule does not itself bar metadata_only or directory listings. metadata_only returns bounded scalars and sliced path text; for an ordinary cardwork read reuse the complete path field, not the metadata slice. Files above 10 MiB do not return inline content even for a narrow line range; try metadata_only or grep on admitted text. Direct reads and directory listings do not load the project search policy. Read .saivage-search-ignore at its exact path if admitted. Explicit ordinary build/dependency files are readable; directory listings omit traversal-excluded entries.`;
const recordMutationHelp =
  "Record writes require record:///<name>?card=<card-id>, e.g. record:///status.md?card=project; &v=N is read-only. Selected scope and name grants apply together. Card-agent self writes leave drafts; eligible inactive nonself writes and Analyst writes directly accept. Another card's open draft conflicts.";
const projectSearchScopeHelp =
  'Recursive discovery skips dependency/build/cache and .git directories. Cardwork discovery skips all symlinks. Other discovery does not follow encountered directory symlinks; an explicit symlink root resolves where the scheme permits it. Native directory searches resolving inside the project and project:/// directory searches apply .saivage-search-ignore literal project-root-relative exclusions. External native and system:/// searches do not load it. A search that needs this policy fails if its source is refused, including when it is the selected configuration or resolves to a reserved publication-shaped file. Explicit file searches do not load that policy. No Git state is inferred. Do not exclude required source or evidence merely to shorten a search or conceal a failed check. External native results are absolute paths; project-native results are project-relative.';
const globDescription = `Find file names in deterministic depth-first string-comparison order; glob matches names, not file contents. ${readAddressHelp} Patterns match relative to the selected root or the displayed path. For cardwork put the exact directory URL in directory and wildcards only in the separate relative pattern. Reuse a whole cardwork match as an address. Each call scans its full eligible name domain afresh, counts the exact total, retains the contiguous max_results window (default 200; 1..1000), and packs within response_bytes (default/maximum 32768; minimum 512) without writing a result artifact. ${projectSearchScopeHelp} record:///<cardId> searches only effective current declared records without namespace scans. work:/// traverses supported process, stash, and work paths read-only. ${collectionHelp}`;
const grepDescription = `Stream-search text with a JavaScript regular expression in pattern, including files too large for inline read. For cardwork put the exact file or directory URL in path, and any relative filename glob in include. Reuse the whole cardwork path field of a match. ${readAddressHelp} After normal path and type dispatch and any include test, grep refuses a directly matched file whose raw content is unavailable (such as the selected configuration or a reserved publication-shaped file, including through admitted aliases). Recursive grep skips such file candidates and continues without scanning their bytes; a directory is not excluded by that file-content rule. Each call searches its full eligible domain afresh in deterministic depth-first string-comparison order, counts the exact total, retains the contiguous max_results window (default 200; 1..1000), and packs within response_bytes (default/maximum 32768; minimum 512) without writing a result artifact. ${projectSearchScopeHelp} ${collectionHelp} Search retains at most 2000 characters per line; content_truncated reports only that an eligible overlong suffix was not searched, not collection incompleteness. grep record:///<cardId> searches effective current declared records without namespace scans and returns record URLs as path. work:/// traverses supported process, stash, and work paths read-only.`;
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

const imageDescription =
  'With the selected workspace grant, inspect one explicitly named non-secret PNG/JPEG at a contained project path, project:/// URL or work:/// URL. For tmp:///<cardId>/<path>, you must also be an active named agent bound to your own card; use a valid target card ID, which need not be your own. cardwork:/// is not an image address. After address and grant checks, a reserved publication-shaped name is refused before filesystem access to the candidate, even if missing or a directory. Resolved reserved file names, selected configuration and other protected sources are refused before loading pixels. Use only images safe to send; do not submit credential or configuration screens. Returns a normalized PNG: internal LLM calls retain an immutable conversation selection; external calls receive PNG bytes without an internal transcript. Default longest side 1600; max_dimension integer 1..16384 or original overrides local resizing only. Orientation precedes aspect-preserving reduction; no upscaling or source edits. Provider detail is omitted (auto); local original does not force provider-original pixels. Source <=32 MiB/40 million pixels, single frame; selected PNG <=16 MiB. For illegible text, use a larger override or an admitted focused screenshot; do not infer unreadable text.';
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
      description: imageDescription,
      resultPolicyTemplate: primaryObservationPolicy,
      inputSchema: () => viewImageInputSchema,
      executor: (ctx, args, signal) => viewImage(ctx, args, signal),
    }),
    defineToolBinder({
      name: 'read',
      description: readDescription,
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
      description: globDescription,
      resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
      inputSchema: () => globWorkspaceInputSchema,
      executor: (ctx, args) => observational(() => runWorkspaceTool(() => globProject(ctx, args))),
    }),
    defineToolBinder({
      name: 'grep',
      description: grepDescription,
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
const globalReadBinder = defineToolBinder<typeof readWorkspaceInputSchema, GlobalWorkspaceContext>({
  name: 'read',
  description: readDescription,
  resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  inputSchema: () => readWorkspaceInputSchema,
  executor: (ctx, args) => observational(() => runWorkspaceRead(analystWorkspace(ctx), args)),
});
const globalImageBinder = defineToolBinder<typeof viewImageInputSchema, GlobalWorkspaceContext>({
  name: 'view_image',
  description: imageDescription,
  resultPolicyTemplate: primaryObservationPolicy,
  inputSchema: () => viewImageInputSchema,
  executor: (ctx, args, signal) => viewImage(analystWorkspace(ctx), args, signal),
});
const globalGlobBinder = defineToolBinder<typeof globWorkspaceInputSchema, GlobalWorkspaceContext>({
  name: 'glob',
  description: globDescription,
  resultPolicyTemplate: OBSERVATIONAL_READ_RESULT_POLICY_TEMPLATE,
  inputSchema: () => globWorkspaceInputSchema,
  executor: (ctx, args) =>
    observational(() => runWorkspaceTool(() => globProject(analystWorkspace(ctx), args))),
});
const globalGrepBinder = defineToolBinder<typeof grepWorkspaceInputSchema, GlobalWorkspaceContext>({
  name: 'grep',
  description: grepDescription,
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
      description: `Create or replace a project, record, tmp, or system file within selected direct-object grants. ${recordMutationHelp}`,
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
      description: `Replace exact text in a project, record, tmp, or system file within selected direct-object grants. Editing an existing file requires reading its content; selected configuration and reserved publication-shaped files are refused before that read, including through admitted aliases. ${recordMutationHelp}`,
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
