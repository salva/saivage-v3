import { mkdirSync } from 'node:fs';
import { integerSchema, sha256Hex } from '../schemas/index.js';
import { lookup } from 'node:dns/promises';
import { dirname, join } from 'node:path';
import net from 'node:net';
import { z } from 'zod';

import type { AgentName } from '../schemas/index.js';
import {
  buildScopedPathUrl,
  settledSuccessBytes,
  toolFailed,
  toolSucceeded,
  WebfetchDataSchema,
  WebfetchInvocationSchema,
  WebfetchTextDataSchema,
  WorkspaceWriteDataSchema,
  RecordMutationResultSchema,
  RecordMutationSuccessSchema,
  websearchInputSchema,
  throwIfPublicationOutcomeUnknown,
  type ToolActionOutcome,
  type WebfetchInvocation,
  type WebfetchMetadata,
  type OutboundHttpEmitter,
  type OutboundObservationSource,
} from '../contracts/index.js';
import { describe } from './tool-definition.js';
import type { ToolContext } from './analyst-tool-types.js';
import {
  defineToolBinder,
  executeToolAction,
  OPERATIONAL_RESULT_POLICY_TEMPLATE,
  type ToolBinder,
} from './invocation.js';
import {
  authorizeWriteProject,
  writeProject,
  type WorkspaceContext,
} from './project-file-tools.js';
import { SAIVAGE_WORK_RELATIVE_DIR, replaceFile } from '../persistence/index.js';
import { runAuditedAnalystTool } from '../agents/tool-api.js';
import {
  admitAnalystRecordWebfetch,
  prepareAnalystRecordWebfetch,
  type PreparedFetchedRecord,
} from '../application/index.js';
import { redactUrl } from '../redaction/index.js';
import { beginOutboundHttp, projectOutboundSource } from '../observability/index.js';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 500_000;
const DEFAULT_MAX_INLINE_BYTES = 100_000;
const MAX_RESULTS = 20;
const MAX_REDIRECTS = 5;
const WEBFETCH_TEXT_RESULT_MAX_BYTES = 1_000_000;

type ReadMode = 'auto' | 'text';

export interface WebProviderContext extends WorkspaceContext {
  readonly outboundHttp?: OutboundHttpEmitter;
  readonly agentName: AgentName;
  readonly analystToolContext?: ToolContext;
}

const websearchSchema = websearchInputSchema;
const webfetchSchema = WebfetchInvocationSchema.extend({
  max_inline_bytes: describe(
    integerSchema.meta({ type: 'integer' }).optional(),
    'Maximum UTF-8 bytes in the no-save text head (default 100000), also bounded by max_bytes and the complete-result limit.',
  ),
  save_as: describe(z.string().optional(), 'Optional scoped path to save fetched text content.'),
}).strict();

function parseHttpUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('URL must use http or https.');
  if (url.username || url.password) throw new Error('URL credentials are not allowed.');
  return url;
}

function privateIpv4(address: string): boolean {
  const parts = address.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255))
    return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function privateIpv6(address: string): boolean {
  const lower = address.toLowerCase();
  return (
    lower === '::1' ||
    lower.startsWith('fe80:') ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('::ffff:127.') ||
    lower.startsWith('::ffff:10.') ||
    lower === '::'
  );
}

async function assertPublicHttpTarget(url: URL): Promise<void> {
  const host = url.hostname;
  const records = await lookup(host, { all: true, verbatim: true });
  if (records.length === 0) throw new Error('URL host did not resolve.');
  for (const record of records) {
    const family = net.isIP(record.address);
    if (family === 4 && privateIpv4(record.address))
      throw new Error(`Blocked private/internal web target: ${host}.`);
    if (family === 6 && privateIpv6(record.address))
      throw new Error(`Blocked private/internal web target: ${host}.`);
    if (family === 0) throw new Error(`Unrecognized resolved address for ${host}.`);
  }
}

function combinedSignal(signal: AbortSignal): AbortSignal {
  return AbortSignal.any([signal, AbortSignal.timeout(DEFAULT_TIMEOUT_MS)]);
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  return (
    signal.aborted ||
    err === signal.reason ||
    (err instanceof DOMException && err.name === 'AbortError')
  );
}

interface MetadataFetchResult {
  kind: 'metadata';
  url: URL;
  response: Response;
}
interface ContentFetchResult {
  kind: 'content';
  url: URL;
  response: Response;
  body: Uint8Array;
  exceededMaxBytes: boolean;
}
type BoundedFetchPolicy =
  | { kind: 'bounded'; maxBytes: number; overflow: 'reject' }
  | { kind: 'bounded'; maxBytes: number; overflow: 'successful-no-save-text'; readMode: ReadMode };
type FetchBodyPolicy = { kind: 'metadata' } | BoundedFetchPolicy;
interface WebHttpObservation {
  emitter?: OutboundHttpEmitter;
  source?: OutboundObservationSource;
  purpose: 'websearch' | 'webfetch';
}
class WebBodyLimitError extends Error {}

async function fetchPublic(
  url: URL,
  policy: { kind: 'metadata' },
  signal: AbortSignal,
  observation: WebHttpObservation,
  redirects?: number,
): Promise<MetadataFetchResult>;
async function fetchPublic(
  url: URL,
  policy: BoundedFetchPolicy,
  signal: AbortSignal,
  observation: WebHttpObservation,
  redirects?: number,
): Promise<ContentFetchResult>;
async function fetchPublic(
  url: URL,
  policy: FetchBodyPolicy,
  signal: AbortSignal,
  observation: WebHttpObservation,
  redirects?: number,
): Promise<MetadataFetchResult | ContentFetchResult>;
async function fetchPublic(
  url: URL,
  policy: FetchBodyPolicy,
  signal: AbortSignal,
  observation: WebHttpObservation,
  redirects = 0,
): Promise<MetadataFetchResult | ContentFetchResult> {
  if (redirects > MAX_REDIRECTS) throw new Error('Too many redirects.');
  await assertPublicHttpTarget(url);
  if (signal.aborted)
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error('Tool invocation was interrupted.');
  const requestSignal = combinedSignal(signal);
  requestSignal.throwIfAborted();
  const http = beginOutboundHttp({
    emitter: observation.emitter,
    context: {
      ...observation.source,
      service: 'web',
      purpose: observation.purpose,
      endpoint: observation.purpose === 'websearch' ? 'web.search' : 'web.public',
      method: 'GET',
    },
  });
  let received = false;
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: requestSignal,
      headers: { 'User-Agent': 'Saivage/0.1 agent-web-tool' },
    });
    received = true;
    http.headers(response);
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      http.body(response.body ? 'cancelled_by_policy' : 'not_consumed');
      const location = response.headers.get('location');
      if (!location) throw new Error('Redirect response did not include Location.');
      const next = parseHttpUrl(new URL(location, url).toString());
      http.terminal('completed', 'none');
      return fetchPublic(next, policy, signal, observation, redirects + 1);
    }
    if (policy.kind === 'metadata') {
      await response.body?.cancel();
      http.body(response.body ? 'cancelled_by_policy' : 'not_consumed');
      http.terminal(response.ok ? 'completed' : 'http_error', response.ok ? 'none' : 'http_status');
      return { kind: 'metadata', url, response };
    }
    const reader = response.body?.getReader();
    if (!reader) {
      http.body('not_consumed');
      http.terminal(response.ok ? 'completed' : 'http_error', response.ok ? 'none' : 'http_status');
      return { kind: 'content', url, response, body: new Uint8Array(), exceededMaxBytes: false };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    let exceededMaxBytes = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength === 0) continue;
      const remaining = policy.maxBytes - total;
      if (value.byteLength <= remaining) {
        total += value.byteLength;
        chunks.push(value);
        continue;
      }
      if (
        policy.overflow === 'reject' ||
        !response.ok ||
        !isTextResponse(response, policy.readMode)
      ) {
        throw new WebBodyLimitError(`Response exceeded max_bytes (${policy.maxBytes}).`);
      }
      if (remaining > 0) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
      }
      exceededMaxBytes = true;
      await reader.cancel();
      break;
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    http.body(exceededMaxBytes ? 'cancelled_by_policy' : 'consumed');
    http.terminal(response.ok ? 'completed' : 'http_error', response.ok ? 'none' : 'http_status');
    return { kind: 'content', url, response, body, exceededMaxBytes };
  } catch (error) {
    throwIfPublicationOutcomeUnknown(error);
    http.terminal(
      requestSignal.aborted ? (signal.aborted ? 'cancelled' : 'timeout') : 'failed',
      requestSignal.aborted
        ? signal.aborted
          ? 'owner_abort'
          : 'deadline'
        : error instanceof WebBodyLimitError
          ? 'body_limit'
          : received
            ? 'protocol'
            : 'network',
    );
    throw error;
  }
}

function headersObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ['content-type', 'content-length', 'last-modified', 'etag']) {
    const value = headers.get(key);
    if (value) out[key] = value;
  }
  return out;
}

function projectWebfetchMetadata({
  url,
  response,
}: {
  url: URL;
  response: Response;
}): WebfetchMetadata {
  return {
    redacted_url: redactUrl(url.toString()),
    status: response.status,
    headers: headersObject(response.headers),
  };
}

function isTextResponse(response: Response, mode: ReadMode): boolean {
  const contentType = response.headers.get('content-type') ?? '';
  return (
    mode === 'text' || /^(text\/)|application\/(json|xml|javascript|xhtml\+xml)/i.test(contentType)
  );
}

function decodeFetchedText(body: Uint8Array, exceededMaxBytes: boolean): string {
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
  return exceededMaxBytes ? decoder.decode(body, { stream: true }) : decoder.decode(body);
}

function packWebfetchText(
  metadata: WebfetchMetadata,
  normalizedText: string,
  maxBytes: number,
  inlineCap: number,
  fetchTruncated: boolean,
): { data: z.infer<typeof WebfetchTextDataSchema>; absoluteStash: string | null } {
  const fetchedTextUtf8Bytes = Buffer.byteLength(normalizedText, 'utf8');
  if (fetchedTextUtf8Bytes > maxBytes)
    throw new Error(`Decoded text exceeded max_bytes (${maxBytes}).`);
  const base = {
    ...metadata,
    kind: 'text' as const,
    fetched_text_utf8_bytes: fetchedTextUtf8Bytes,
    fetch_truncated: fetchTruncated,
  };
  const resultBytes = (data: unknown): number =>
    Buffer.byteLength(settledSuccessBytes(data), 'utf8');
  if (fetchedTextUtf8Bytes <= inlineCap) {
    const complete = WebfetchTextDataSchema.parse({
      ...base,
      head: normalizedText,
      head_utf8_bytes: fetchedTextUtf8Bytes,
      head_complete: true,
    });
    if (resultBytes(complete) <= WEBFETCH_TEXT_RESULT_MAX_BYTES)
      return { data: complete, absoluteStash: null };
  }
  if (fetchedTextUtf8Bytes === 0)
    throw new Error('Webfetch text result exceeded the complete-result byte limit.');

  const hash = sha256Hex(normalizedText).slice(0, 16);
  const filename = `webfetch-${Date.now()}-${hash}.txt`;
  const contentUrl = buildScopedPathUrl('work', ['tmp', 'stash', filename]);
  const fixed = WebfetchTextDataSchema.parse({
    ...base,
    head: '',
    head_utf8_bytes: 0,
    head_complete: false,
    content_url: contentUrl,
  });
  if (resultBytes(fixed) > WEBFETCH_TEXT_RESULT_MAX_BYTES)
    throw new Error('Webfetch text result metadata exceeded the complete-result byte limit.');

  const endpoints: Array<{ end: number; bytes: number }> = [{ end: 0, bytes: 0 }];
  let end = 0;
  let bytes = 0;
  for (const character of normalizedText) {
    end += character.length;
    bytes += Buffer.byteLength(character, 'utf8');
    if (bytes > inlineCap || bytes === fetchedTextUtf8Bytes) break;
    endpoints.push({ end, bytes });
  }
  const candidate = (index: number) =>
    WebfetchTextDataSchema.parse({
      ...base,
      head: normalizedText.slice(0, endpoints[index]!.end),
      head_utf8_bytes: endpoints[index]!.bytes,
      head_complete: false,
      content_url: contentUrl,
    });
  let low = 0;
  let high = endpoints.length - 1;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (resultBytes(candidate(middle)) <= WEBFETCH_TEXT_RESULT_MAX_BYTES) low = middle;
    else high = middle - 1;
  }
  const data = candidate(low);
  return { data, absoluteStash: `${SAIVAGE_WORK_RELATIVE_DIR}/tmp/stash/${filename}` };
}

function stripHtml(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ddgResults(
  html: string,
  base: URL,
  max: number,
): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const anchorRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorRe)) {
    if (results.length >= max) break;
    try {
      const href = new URL(match[1].replace(/&amp;/g, '&'), base);
      const uddg = href.searchParams.get('uddg');
      const url = uddg ? new URL(uddg) : href;
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      if (url.username || url.password) continue;
      results.push({ title: stripHtml(match[2]), url: url.toString(), snippet: '' });
    } catch {
      // Skip malformed search results.
    }
  }
  return results;
}

async function websearchCore(
  params: { query: string; max_results?: number },
  signal: AbortSignal = new AbortController().signal,
  wait?: <T>(promise: Promise<T>) => Promise<T>,
  observation: WebHttpObservation = { purpose: 'websearch' },
): Promise<ToolActionOutcome> {
  try {
    const query = params.query.trim();
    if (!query) return toolFailed('query is required.');
    const max = Math.min(Math.max(params.max_results ?? 10, 1), MAX_RESULTS);
    const url = parseHttpUrl(`https://duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
    const fetchPromise = fetchPublic(
      url,
      { kind: 'bounded', maxBytes: DEFAULT_MAX_BYTES, overflow: 'reject' },
      signal,
      observation,
    );
    const fetched = await (wait ? wait(fetchPromise) : fetchPromise);
    if (!fetched.response.ok)
      return toolFailed(`Search provider returned HTTP ${fetched.response.status}.`);
    const html = Buffer.from(fetched.body).toString('utf8');
    return toolSucceeded({ query, results: ddgResults(html, fetched.url, max) });
  } catch (err) {
    throwIfPublicationOutcomeUnknown(err);
    if (isAbortError(err, signal)) throw err;
    return toolFailed(err instanceof Error ? err.message : String(err));
  }
}

async function webfetchCore(
  ctx: WebProviderContext,
  params: WebfetchInvocation,
  signal: AbortSignal = new AbortController().signal,
  wait?: <T>(promise: Promise<T>) => Promise<T>,
  observation: WebHttpObservation = { purpose: 'webfetch' },
): Promise<ToolActionOutcome> {
  try {
    if (!ctx.authority?.tools.some(({ name }) => name === 'webfetch'))
      return toolFailed("Tool 'webfetch' is not selected.");
    const url = parseHttpUrl(params.url);
    const maxBytes = Math.min(Math.max(params.max_bytes ?? DEFAULT_MAX_BYTES, 1), 1_000_000);
    if (params.metadata_only && params.save_as)
      return toolFailed('metadata_only cannot be combined with save_as.');
    if (params.save_as) {
      if (params.save_as.startsWith('record:///')) {
        if (!ctx.recordMutations || !ctx.authority)
          throw new Error('Card record Webfetch requires bound runtime authority.');
        const admission = ctx.recordMutations.admit({
          path: params.save_as,
          operation: 'write',
          surface: 'card_agent',
          agentName: ctx.agentName,
          authority: ctx.authority,
          requiredTools: ['write', 'webfetch'],
        });
        if ('kind' in admission) return toolFailed(admission.error, admission.data);
      } else {
        authorizeWriteProject(ctx, { path: params.save_as });
      }
    }
    if (params.metadata_only) {
      const fetchPromise = fetchPublic(url, { kind: 'metadata' }, signal, observation);
      const fetched = await (wait ? wait(fetchPromise) : fetchPromise);
      const metadata = projectWebfetchMetadata(fetched);
      return toolSucceeded(WebfetchDataSchema.parse({ ...metadata, metadata_only: true }));
    }
    const mode = params.read_mode ?? 'auto';
    const fetchPromise = fetchPublic(
      url,
      params.save_as
        ? { kind: 'bounded', maxBytes, overflow: 'reject' }
        : { kind: 'bounded', maxBytes, overflow: 'successful-no-save-text', readMode: mode },
      signal,
      observation,
    );
    const fetched = await (wait ? wait(fetchPromise) : fetchPromise);
    const metadata = projectWebfetchMetadata(fetched);
    if (!fetched.response.ok)
      return toolFailed(`HTTP ${metadata.status} for ${metadata.redacted_url}.`);
    const isText = isTextResponse(fetched.response, mode);
    if (!isText)
      return toolSucceeded(
        WebfetchDataSchema.parse({
          ...metadata,
          bytes: fetched.body.byteLength,
          content: null,
          binary: true,
        }),
      );
    if (params.save_as) {
      const text = Buffer.from(fetched.body).toString('utf8');
      const rawWrite = await writeProject(ctx, { path: params.save_as, content: text }, [
        'write',
        'webfetch',
      ]);
      if (params.save_as.startsWith('record:///')) {
        const result = RecordMutationResultSchema.parse(rawWrite);
        if (result.kind === 'rejected') return toolFailed(result.error, result.data);
        const data = WebfetchDataSchema.parse({
          ...metadata,
          saved_as: result.data.current_url,
          write: { kind: 'record', data: result.data },
          bytes: Buffer.byteLength(text, 'utf8'),
        });
        return result.record_observations
          ? toolRecordSucceeded(data, 'mutation', result.record_observations)
          : toolSucceeded(data);
      }
      if (rawWrite.kind !== 'applied')
        throw new Error('Filesystem Webfetch save returned a record rejection.');
      const data = WorkspaceWriteDataSchema.parse(rawWrite.data);
      return toolSucceeded(
        WebfetchDataSchema.parse({
          ...metadata,
          saved_as: data.target,
          write: { kind: 'workspace_file', data },
          bytes: Buffer.byteLength(text, 'utf8'),
        }),
      );
    }
    const text = decodeFetchedText(fetched.body, fetched.exceededMaxBytes);
    const inlineCap = Math.min(
      Math.max(params.max_inline_bytes ?? DEFAULT_MAX_INLINE_BYTES, 1),
      maxBytes,
    );
    const packed = packWebfetchText(metadata, text, maxBytes, inlineCap, fetched.exceededMaxBytes);
    if (packed.absoluteStash !== null) {
      const absolute = join(ctx.projectRoot, packed.absoluteStash);
      mkdirSync(dirname(absolute), { recursive: true });
      replaceFile(absolute, Buffer.from(text, 'utf8'));
    }
    return toolSucceeded(packed.data);
  } catch (err) {
    throwIfPublicationOutcomeUnknown(err);
    if (isAbortError(err, signal)) throw err;
    return toolFailed(err instanceof Error ? err.message : String(err));
  }
}

async function fetchAnalystRecord(
  input: { url: string; read_mode?: ReadMode; max_bytes?: number },
  signal: AbortSignal,
  observation: WebHttpObservation,
): Promise<PreparedFetchedRecord> {
  const url = parseHttpUrl(input.url);
  const maxBytes = Math.min(Math.max(input.max_bytes ?? DEFAULT_MAX_BYTES, 1), 1_000_000);
  const fetched = await fetchPublic(
    url,
    { kind: 'bounded', maxBytes, overflow: 'reject' },
    signal,
    observation,
  );
  const metadata = projectWebfetchMetadata(fetched);
  if (!fetched.response.ok)
    throw new Error(`HTTP ${metadata.status} for ${metadata.redacted_url}.`);
  const contentType = metadata.headers['content-type'] ?? '';
  const mode = input.read_mode ?? 'auto';
  const isText =
    mode === 'text' ||
    (mode === 'auto' &&
      /^(text\/)|application\/(json|xml|javascript|xhtml\+xml)/i.test(contentType));
  if (!isText) throw new Error('Analyst brief record webfetch requires a text response.');
  return { content: Buffer.from(fetched.body).toString('utf8'), metadata };
}

const fetchHelp =
  'Fetch a public HTTP(S) URL without credentials; private-network protections apply. Returned URL metadata hides userinfo and query values and drops the fragment. Without save_as no destination grant is needed. Use metadata_only without save_as. max_bytes defaults to 500000 (maximum 1000000). Binary results report size, not a body or save receipt.';
const fetchTextHelp =
  'Successful no-save text includes head. fetched_text_utf8_bytes counts all retained normalized text; head_utf8_bytes counts the inline head. head_complete means all retained text fits inline; fetch_truncated separately flags a shortened fetch. If the head is incomplete, content_url names the full retained text, not the remote remainder; use it with admitted read access if available. The settled text result is capped at 1000000 UTF-8 bytes.';
const fetchSaveHelp =
  'Use save_as only when both webfetch and write grant the destination, checked before HTTP and freshly at save. A successful text save returns a write receipt instead of a head. Use admitted project-relative, project:/// or system:/// files with both workspace grants; work:/// is read-only evidence. For records both grants must match scope and name: current record:///<name>?card=<cardId> only, never &v=N.';
const cardFetchHelp =
  'With both workspace grants and an active named caller bound to its own card, use canonical cardwork:///<cardId>/public/<path>, cardwork:///<cardId>/repos/<checkout>/<path> or tmp:///<cardId>/<path> for a valid own or peer card here. Encode cardwork segments with uppercase UTF-8 percent escapes outside URI unreserved characters; no queries, fragments or symlinks. Own public or tmp saves can establish the work root; peers require an existing ordinary work root, below which missing area and nested parents can be created. repos always requires an existing ordinary named checkout. Reuse the whole cardwork saved_as or write.data.target URL, never a preview or slice.';
const globalFetchHelp = 'Global saves cannot target tmp:/// or cardwork:///.';

export const webToolBinders = (
  scope: 'card' | 'global',
): readonly ToolBinder<WebProviderContext, any>[] =>
  Object.freeze([
    defineToolBinder({
      name: 'websearch',
      description:
        'Search the public web for documentation and data sources. Results omit destinations whose URLs contain a username or password.',
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => websearchSchema,
      executor: (ctx, args, signal, invocation) =>
        executeToolAction('none', () =>
          websearchCore(
            args,
            signal,
            invocation?.kind === 'llm' ? invocation.waits.waitExternal : undefined,
            {
              emitter: ctx.outboundHttp,
              source:
                invocation?.kind === 'llm'
                  ? projectOutboundSource(invocation.sessionId, invocation.sourceInputId)
                  : undefined,
              purpose: 'websearch',
            },
          ),
        ),
    }),
    defineToolBinder({
      name: 'webfetch',
      description: [
        fetchHelp,
        fetchTextHelp,
        fetchSaveHelp,
        scope === 'card' ? cardFetchHelp : globalFetchHelp,
      ].join('\n\n'),
      resultPolicyTemplate: OPERATIONAL_RESULT_POLICY_TEMPLATE,
      inputSchema: () => webfetchSchema,
      executor: (ctx, args, signal, invocation) =>
        executeToolAction('none', async () => {
          const observation: WebHttpObservation = {
            emitter: ctx.outboundHttp,
            source:
              invocation?.kind === 'llm'
                ? projectOutboundSource(invocation.sessionId, invocation.sourceInputId)
                : undefined,
            purpose: 'webfetch',
          };
          const analyst = ctx.analystToolContext;
          if (!analyst || !args.save_as?.startsWith('record:///'))
            return webfetchCore(
              ctx,
              args,
              signal,
              invocation?.kind === 'llm' ? invocation.waits.waitExternal : undefined,
              observation,
            );
          const preparedContext: ToolContext = {
            ...analyst,
            analystPreparation: {
              records: analyst.analystMutations!.recordMutations,
              web: {
                fetchText: (input) => {
                  const pending = fetchAnalystRecord(input, signal, observation);
                  return invocation?.kind === 'llm'
                    ? invocation.waits.waitExternal(pending)
                    : pending;
                },
              },
            },
          };
          return runAuditedAnalystTool(
            preparedContext,
            {
              url: args.url,
              read_mode: args.read_mode,
              max_bytes: args.max_bytes,
              save_as: args.save_as,
            },
            {
              action: 'record.write',
              safety_class: 'low',
              target_kind: 'card',
              getTargetId: (input) => input.save_as,
              lifecycle: {
                kind: 'intervention_ready',
                timing: 'before_pre_network_admission_and_immediate_before_mutation',
              },
              admitBeforePrepare: admitAnalystRecordWebfetch,
              prepare: prepareAnalystRecordWebfetch,
              mutate: (prepared, input, mutation) => {
                const outcome = mutation.services.recordMutations.write(
                  input.save_as,
                  prepared.content,
                  ['write', 'webfetch'],
                );
                if (outcome.kind === 'denied' || !outcome.success) return outcome;
                const result = RecordMutationSuccessSchema.parse({
                  kind: 'applied',
                  data: outcome.data,
                });
                return {
                  kind: 'returned',
                  success: true,
                  record_observations: outcome.record_observations,
                  data: WebfetchDataSchema.parse({
                    ...prepared.metadata,
                    saved_as: result.data.current_url,
                    write: { kind: 'record', data: result.data },
                    bytes: Buffer.byteLength(prepared.content, 'utf8'),
                  }),
                };
              },
            },
            signal,
          ).then((executed) => executed.providerOutcome);
        }),
    }),
  ]);
import { toolRecordSucceeded } from '../contracts/index.js';
