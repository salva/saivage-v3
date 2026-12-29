import { asRecord, cardPart, oneLine, pathLabel, pathParts, summaryPathParts, urlLabel, processLogPart, str, textPart, webfetchContentPart } from './helpers';
import type { InlinePart, ResultPresenterContext, ResultPresenterResult, SemanticSection, ToolPresenter } from './types';
import { workspaceNavigationIntentSchema } from '@saivage/contracts/workspace-navigation';
import { ConversationSessionIdSchema } from '@saivage/schemas/conversation-session-id';
import { agentNameSchema, cardAgentSessionId, mcpAccessPolicySchema, nonRootCardIdSchema, positiveSafeIntegerSchema, uuidV4Schema } from '@saivage/schemas';

type Facts = Record<string, unknown>;
type Field = string | readonly [string, string, jsonString?: (row: Facts) => boolean];
const valueText = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value, null, 2);
const valueLanguage = (value: unknown): 'text' | 'json' => typeof value === 'string' ? 'text' : 'json';
export function valueParts(value: unknown, pretty = true): InlinePart[] {
  const text = pretty ? valueText(value) : typeof value === 'string' ? value : JSON.stringify(value);
  return textPart(text).map((part) => ({ ...part, language: valueLanguage(value) }));
}
function fields(title: string, facts: Facts | null, keys: readonly Field[]): SemanticSection {
  return { title, fields: keys.flatMap((key) => {
    const [name, label, jsonString] = typeof key === 'string' ? [key, key.replaceAll('_', ' ')] as const : key;
    if (!facts || !Object.hasOwn(facts, name)) return [];
    const value = facts[name];
    const parts: InlinePart[] = typeof value === 'string' && jsonString?.(facts)
      ? [{ kind: 'text', text: value, language: 'json' }]
      : (name === 'session_id' || name === 'id' && keys.includes('session_scope')) && ConversationSessionIdSchema.safeParse(value).success
      ? [{ kind: 'session', id: value as string, label: value as string }]
      : ['card_id', 'parent_id', 'parent', 'id'].includes(name) && typeof value === 'string' && /^(project|card-[a-z]+(?:-[a-z]+){0,11})$/.test(value)
      ? cardPart(value, value) : ['path', 'target', 'current_url', 'accepted_version_url', 'version_url', 'record_url', 'saved_as'].includes(name) && typeof value === 'string'
        ? pathParts(value) : valueParts(value);
    return [{ label, parts }];
  }) };
}
function content(title: string, value: unknown, disclosure = false): SemanticSection[] {
  if (value === undefined) return [];
  const slice = asRecord(value);
  if (slice && typeof slice.content === 'string' && typeof slice.utf8_bytes === 'number' && typeof slice.offset_bytes === 'number' && typeof slice.next_offset_bytes === 'number') return [fields(`${title} — text slice coverage`, slice, ['utf8_bytes', 'offset_bytes', 'next_offset_bytes', 'total_bytes']), { title, content: slice.content, disclosure }];
  return [{ title, content: valueText(value), language: valueLanguage(value), disclosure }];
}
const cardFields = ['id', 'type', 'status', 'title', 'parent', 'depth', 'children_count', 'descendants', 'depth_omitted', 'head_id'] as const;
const recordFields = ['name', 'format', 'state', ['revision', 'Mutable revision'], 'head_id', 'current_url', 'accepted_version_url'] as const;
function page(title: string, value: unknown, keys: readonly Field[] = [], paths = false): SemanticSection[] {
  if (value === undefined) return [];
  const p = asRecord(value);
  const items = p?.items;
  if (!Array.isArray(items)) return content(`${title} — presentation unavailable`, value);
  return [fields(`${title} — recorded coverage`, p, ['total', 'position', 'returned', 'next']), ...list(title, items, keys, paths)];
}
function list(title: string, value: unknown, keys: readonly Field[] = [], paths = false): SemanticSection[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return content(`${title} — presentation unavailable`, value);
  return [{ title, items: value.map((item, index) => {
    const row = asRecord(item);
    if (typeof row?.content_hex === 'string') return partialJsonItem(`Partial JSON item ${index + 1} (not a complete observation)`, row, row.content_hex);
    if (paths && typeof item === 'string') return { title: `${title} ${index + 1}`, fields: [{ label: 'Path', parts: pathParts(item) }] };
    if (paths) return { title: `${title} ${index + 1}`, content: valueText(item), language: 'json' };
    if (!row) return { title: `${title} ${index + 1}`, content: valueText(item), language: valueLanguage(item) };
    return fields(`${title} ${index + 1}`, row, keys);
  }) }];
}
function partialJsonItem(title: string, row: Facts, hex: string): SemanticSection {
  return { ...fields(title, row, ['utf8_bytes', 'offset_bytes', 'next_offset_bytes', 'total_bytes']), content: hex };
}
function readLinePage(value: unknown): SemanticSection[] {
  if (value === undefined) return [];
  const p = asRecord(value);
  const items = p?.items;
  if (!Array.isArray(items)) return content('Lines — presentation unavailable', value);
  return [
    fields('Lines — recorded coverage', p, ['total', 'position', 'returned', 'next']),
    items.length === 0 ? { title: 'No line items recorded', content: 'This page is empty.' } : {
      title: 'Lines (returned order)',
      items: items.map((item, index) => {
        const row = asRecord(item);
        if (typeof row?.content_hex === 'string')
          return partialJsonItem(`Partial JSON hex item ${index + 1} (not a complete line)`, row, row.content_hex);
        if (typeof row?.line === 'number' && typeof row.text === 'string')
          return { title: `Line ${row.line}${row.text === '' ? ' (empty text)' : ''}`, content: row.text, language: 'text' };
        return content('Line item — presentation unavailable', item)[0]!;
      }),
    },
  ];
}
function facts(...values: (string | undefined)[]): string {
  return values.filter(Boolean).join(' · ');
}
function success(ctx: ResultPresenterContext): boolean {
  return ctx.envelope.success === true && ctx.dataRecord?.outcome_unknown !== true;
}
function observationOutcome(ctx: ResultPresenterContext, ...values: string[]): string | undefined {
  return facts(...values) || (success(ctx) ? 'Presentation unavailable' : undefined);
}
function count(value: unknown, noun: string): string {
  const p = asRecord(value);
  return Array.isArray(value) ? `${value.length} ${noun} recorded` : typeof p?.returned === 'number' && typeof p.total === 'number'
    ? `${p.returned} of ${p.total} selected ${noun}` : '';
}
function observed(headline: string, sections: SemanticSection[], outcome?: string, target?: InlinePart[]): ResultPresenterResult {
  return { headline: textPart(headline, 56), sections, outcome, target };
}
function collectionCoverage(value: unknown): string {
  const p = asRecord(value);
  const items = p?.items;
  const position = asRecord(p?.position);
  const partial = p?.next !== undefined && p.next !== null
    || typeof p?.returned === 'number' && typeof p.total === 'number' && p.returned < p.total
    || typeof position?.item_index === 'number' && position.item_index > 0
    || typeof position?.item_byte_offset === 'number' && position.item_byte_offset > 0;
  return facts(partial ? 'Partial coverage' : '', Array.isArray(items) && items.some((item) => asRecord(item)?.content_hex !== undefined) ? 'Partial JSON items' : '');
}
function sliceCoverage(value: unknown, total?: unknown): string {
  const slice = asRecord(value);
  const bytes = total ?? slice?.total_bytes;
  return slice && (typeof slice.offset_bytes === 'number' && slice.offset_bytes > 0 || typeof slice.next_offset_bytes === 'number' && typeof bytes === 'number' && slice.next_offset_bytes < bytes) ? 'Partial content coverage' : '';
}
function request(action: string, keys: readonly Field[], target?: (a: Facts) => InlinePart[], blocks: readonly Field[] = []): ToolPresenter['call'] {
  return (a) => {
    const parts = target?.(a) ?? [];
    return { headline: target && !parts.length ? textPart('No target supplied') : parts, sections: [fields(`Requested ${action}`, a, keys), ...blocks.flatMap((key) => {
      const [name, label] = typeof key === 'string' ? [key, key.replaceAll('_', ' ')] : key;
      return a[name] === undefined ? [] : [{ title: label, content: valueText(a[name]), language: valueLanguage(a[name]) }];
    })] };
  };
}
function propagation(r: Facts | null): SemanticSection[] {
  const p = asRecord(r?.propagation);
  return p ? [fields('Propagation (separate from principal effect)', p, ['ok', 'partial', 'error'])] : [];
}
function propagationSummary(r: Facts | null): string {
  const p = asRecord(r?.propagation);
  return p?.partial === true || p?.ok === false ? 'Partial propagation' : '';
}
function processResult(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  if (!r) return observed('', [], 'Process observation not reported');
  const exit = r.exit_code;
  const outcome = r.status === 'running' ? 'Running at observation' : typeof exit === 'number'
    ? facts(exit === 0 ? 'Exited' : 'Process failed', `exit ${exit}`, typeof r.status === 'string' && r.status !== 'exited' ? `recorded status: ${r.status}` : '')
    : typeof r.status === 'string' ? `Recorded process status: ${r.status}` : 'Presentation unavailable';
  const sections: SemanticSection[] = [fields('Recorded process', r, ['status', 'exit_code', 'process_id'])];
  for (const stream of ['stdout', 'stderr'] as const) {
    const link = processLogPart(r[`${stream}_url`], stream);
    sections.push({ ...fields(`${stream} — recorded head coverage`, r, [[`${stream}_complete`, 'Head complete'], [`${stream}_bytes`, 'Source bytes'], [`${stream}_url`, 'Output URL']]), ...(link ? { fields: [...fields('', r, [[`${stream}_complete`, 'Head complete'], [`${stream}_bytes`, 'Source bytes']]).fields!, { label: 'Output', parts: [link] }] } : {}) });
    sections.push(...content(stream, r[stream], true));
  }
  const coverage = r.stdout_complete === false || r.stderr_complete === false ? 'Output head incomplete' : '';
  return { outcome: facts(outcome, coverage), status: typeof exit === 'number' && exit !== 0 || r.status === 'failed' ? 'error' : 'neutral', headline: [], sections, target: textPart(r.process_id) };
}
function recordResult(r: Facts): ResultPresenterResult {
  const draft = r.state === 'open' && r.surface === 'card_agent';
  const accepted = r.state === 'closed' && (r.surface === 'analyst' || r.surface === 'card_acceptance');
  const outcome = facts(draft ? 'Draft updated' : accepted ? 'Record accepted' : r.code ? 'Refused' : 'Record mutation reported', propagationSummary(r));
  return observed(str(asRecord(r.propagation)?.error), [fields('Record mutation', r, ['card_id', 'name', 'state', 'surface', ['revision', 'Mutable revision'], 'head_id', 'current_url', ['accepted_version_url', draft ? 'Retained accepted version' : 'Accepted version'], 'bytes', 'written', 'code', 'reason', 'current_head', 'occurrences', 'replace_all_required', 'restart_required']), ...propagation(r)], outcome, summaryPathParts(r.current_url));
}
function fileMutation(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  if (r && (r.surface !== undefined || r.code !== undefined)) return recordResult(r);
  const effect = ctx.name === 'write' ? r?.written : ctx.name === 'edit' ? r?.edited : r?.applied;
  const outcome = effect === true ? 'Applied' : effect === false ? 'Not applied'
    : ctx.envelope.success === false || r?.outcome_unknown === true ? undefined : 'Effect not reported';
  const detail = ctx.name === 'edit' && typeof r?.replacements === 'number' ? `${r.replacements} replacements` : ctx.name === 'apply_patch' ? count(r?.changed_files, 'changed paths') : typeof r?.bytes === 'number' ? `${r.bytes} bytes` : '';
  return observed(detail, [fields('Recorded file effect', r, ['destination_kind', 'target', 'path', 'bytes', 'written', 'replacements', 'edited', 'applied']), ...list('Changed paths (returned order)', r?.changed_files)], outcome, summaryPathParts(r?.target ?? r?.path));
}
function restartTarget(a: Facts): InlinePart[] {
  return [...cardPart(a.card_id), ...textPart(typeof a.agent_name === 'string' ? ` · ${a.agent_name}` : '')];
}
function restartConversation(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  if (!success(ctx)) return observed('', []);
  const keys = [
    'card_id', 'agent_name', 'session_id', 'previous_segment_id', 'previous_segment_version', 'segment_id', 'segment_version',
  ];
  const card = nonRootCardIdSchema.safeParse(r?.card_id);
  const agent = agentNameSchema.safeParse(r?.agent_name);
  const previous = positiveSafeIntegerSchema.safeParse(r?.previous_segment_version);
  const selected = positiveSafeIntegerSchema.safeParse(r?.segment_version);
  if (!r || Object.keys(r).length !== keys.length || !card.success || !agent.success ||
      r.session_id !== cardAgentSessionId(agent.data, card.data) ||
      !uuidV4Schema.safeParse(r.previous_segment_id).success || !uuidV4Schema.safeParse(r.segment_id).success ||
      r.previous_segment_id === r.segment_id || !previous.success || !selected.success ||
      selected.data !== previous.data + 1) return observed('', [], 'Presentation unavailable');
  return observed('', [fields('Recorded conversation selection', r, keys)],
    `Selected segment ${selected.data} · No launch`, restartTarget(r));
}
function cardMutation(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const card = asRecord(r?.card);
  const lifecycle = asRecord(card?.lifecycle);
  const operatorSummary = asRecord(r?.operator_summary);
  const cardError = operatorSummary?.error ?? lifecycle?.error;
  const outcome = ctx.name === 'activate_card' ? str(r?.outcome) || 'Child outcome not reported'
    : ctx.name === 'delete_card' ? count(r?.deleted, 'deleted cards') : str(card?.status) || str(r?.status) || 'Card effect not reported';
  const state = facts(outcome, cardError || operatorSummary?.hasError === true ? 'Card error recorded' : '', operatorSummary?.blocked === true ? 'Blocked' : '', propagationSummary(r));
  return observed(str(cardError ?? asRecord(r?.propagation)?.error), [fields('Recorded card', card, ['id', 'type', 'parent', 'status', 'title', 'version_seq', 'status_text']), fields('Recorded card lifecycle', lifecycle, ['status', 'result', 'error', 'completed_at']), fields('Recorded Analyst operator summary', operatorSummary, ['blocked', 'hasError', 'error', 'completedAt', 'stale']), fields('Recorded card effect', r, ['card_id', 'parent_id', 'parent', 'status', 'logical_path', 'outcome', 'summary', 'result', 'changed', 'reason', 'missing', 'extra']), ...list('Cancelled cards (returned order)', r?.cancelled_card_ids, ['card_id']), ...list('Deleted cards (returned order)', r?.deleted, ['card_id']), ...list('Top-level deleted roots', r?.top_level_deleted, ['card_id']), ...propagation(r)], state || undefined, cardPart(card?.id ?? r?.card_id ?? r?.parent_id));
}
function readResult(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const selected = r?.lines ?? r?.entries ?? r?.records;
  const outcome = observationOutcome(ctx,
    r?.metadata_only === true ? 'Metadata only' : '',
    r?.too_large === true ? 'Content omitted — too large' : '',
    count(selected, r?.lines ? 'line items' : r?.records ? 'records' : 'entries'),
    typeof r?.total_bytes === 'number' ? `${r.total_bytes} source bytes` : '',
    collectionCoverage(selected), sliceCoverage(r?.content, r?.total_bytes), sliceCoverage(r?.path));
  const target = summaryPathParts(typeof r?.path === 'string' ? r.path : r?.record_url);
  return observed(str(r?.message), [fields('Returned location and metadata', r, [...(asRecord(r?.path) ? [] : ['path']), 'record_url', 'card_id', 'name', 'format', 'state', ['revision', 'Mutable revision'], 'head_id', 'version', 'accepted_version_url', 'committed_at', 'metadata_only', 'is_directory', 'entries_count', 'total_entries', 'size', 'mtime', 'total_bytes', 'too_large', 'max_bytes', 'message']), ...(asRecord(r?.path) ? content('Returned path slice', r?.path) : []), ...content('Recorded content', r?.content), ...page('Directory entries', r?.entries, ['name', 'type']), ...page('Records', r?.records, recordFields), ...readLinePage(r?.lines)], outcome, target);
}
const workspaceResolutionPresenter: ToolPresenter = {
  action: 'Resolve workspace URL',
  call: (args) => {
    const url = typeof args.url === 'string' && Object.keys(args).length === 1 ? args.url : 'URL omitted';
    return {
      headline: textPart(url, 48),
      sections: [{ title: 'Requested workspace URL', fields: [{ label: 'URL', parts: textPart(url) }] }],
    };
  },
  result: ({ envelope, dataRecord: data }) => {
    if (envelope.success === false) return observed('', []);
    const file = data?.kind === 'file' && typeof data.directory === 'string';
    const directory = data?.kind === 'directory';
    if (typeof data?.path !== 'string' || (!file && !directory) || Object.keys(data).length !== (file ? 3 : 2))
      return observed('', [], 'Presentation unavailable');
    return observed('', [{
      title: 'Recorded workspace resolution',
      fields: [
        { label: 'Kind', parts: textPart(data.kind) },
        { label: 'Path', parts: textPart(data.path) },
        ...(file ? [{ label: 'Parent directory', parts: textPart(data.directory) }] : []),
      ],
    }], 'Resolution recorded');
  },
};
function inspection(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const catalogKey = ctx.name === 'list_cards' ? 'cards' : ctx.name === 'get_tree' ? 'nodes' : ctx.name === 'list_card_versions' ? 'versions' : '';
  const selection = catalogKey ? r?.[catalogKey] : r?.content;
  const card = asRecord(r?.card);
  const current = ctx.name === 'get_card';
  const section = typeof r?.section === 'string' ? r.section : '';
  const summary = section === 'summary';
  const identity = cardPart(r?.card_id ?? r?.root_id);
  const conflict = current && (identity[0]?.kind !== 'card'
    || ctx.requestedCardId !== undefined && ctx.requestedCardId !== r?.card_id
    || (summary || card?.id !== undefined) && card?.id !== r?.card_id);
  const title = current && summary && !conflict && success(ctx) && typeof card?.title === 'string' && card.title.trim()
    ? card.title : undefined;
  const target = conflict ? [] : title ? cardPart(r?.card_id, title) : identity;
  const recorded = fields('Recorded card summary', card, ['id', 'type', 'status', 'title', 'parent', 'created_at', 'updated_at', 'status_text']);
  const titleField = recorded.fields?.find(field => field.label === 'title');
  if (titleField && title) titleField.parts = target;
  const nodes = asRecord(r?.nodes)?.items;
  const depthOmitted = Array.isArray(nodes) && nodes.some((node) => asRecord(node)?.depth_omitted === true);
  const version = typeof r?.version === 'number' ? `Version ${r.version}`
    : typeof r?.from_version === 'number' && typeof r.to_version === 'number' ? `Versions ${r.from_version} → ${r.to_version}` : '';
  const selected = summary ? facts('Summary', typeof card?.status === 'string' ? card.status : '')
    : section === 'workflow' ? 'Workflow' : count(selection, catalogKey || section || 'items');
  const outcome = observationOutcome(ctx,
    success(ctx) ? conflict ? 'Presentation unavailable' : facts(version, selected) : '',
    typeof r?.total_bytes === 'number' ? `${r.total_bytes} source bytes` : '',
    collectionCoverage(selection), sliceCoverage(r?.content, r?.total_bytes), sliceCoverage(r?.diff),
    depthOmitted ? 'Depth omitted' : '');
  return {
    ...observed('', [
      fields('Selected card / immutable history', r, ['card_id', 'root_id', 'depth', 'section', 'head_id', ['version_seq', 'Current mutation revision'], ['version', 'Immutable history version'], 'entry_id', 'published_at', 'artifact_kind', 'artifact_sha256', 'observation_sha256', 'from_version', 'to_version', 'from_artifact', 'to_artifact', 'record_name', 'version_url', 'content_source', 'content_sha256', 'total_bytes', 'notification_recipient', 'planning_target', 'permitted_child_types', 'current_process_position']),
      recorded,
      ...(catalogKey ? page(catalogKey, selection, catalogKey === 'versions' ? ['entry_id', ['version', 'Immutable history version'], 'published_at', 'artifact_kind', 'change'] : cardFields) : []),
      ...(asRecord(r?.content)?.items ? page(`Selected ${section} (returned order)`, r?.content, section === 'records' ? recordFields : cardFields) : content('Selected content', r?.content)),
      ...content('Recorded diff (text slice)', r?.diff),
    ], outcome, target),
    status: conflict ? 'error' : undefined,
  };
}
function messageHasJsonContent(row: Facts): boolean {
  const policy = asRecord(row.context_policy);
  return row.kind === 'tool_call' || row.kind === 'tool_result' || row.kind === 'content_policy_refusal'
    || (row.kind === 'activity' && policy?.kind === 'structural' && policy.behavior === 'activation_boundary');
}
function agentSession(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const section = r?.section;
  const selected = typeof section === 'string' && ['messages', 'context', 'diagnostics', 'message'].includes(section) ? asRecord(r?.[section]) : null;
  const position = asRecord(selected?.position);
  const next = asRecord(selected?.next);
  if (!selected || !Array.isArray(selected.items) || typeof selected.total !== 'number' || typeof selected.returned !== 'number'
    || typeof position?.item_index !== 'number' || typeof position.item_byte_offset !== 'number'
    || selected.next !== null && (typeof next?.item_index !== 'number' || typeof next.item_byte_offset !== 'number')) {
    if (!success(ctx)) return observed('', r && (Object.hasOwn(r, 'segment_id') || Object.hasOwn(r, 'segment_version')) ? [fields('Recorded segment locator', r, ['segment_id', 'segment_version'])] : []);
    return observed('', [], 'Presentation unavailable');
  }
  const metadata = fields('Recorded observation (not a live monitor)', r, ['session', 'ownership', 'segment_version', 'segment_id', 'section', 'has_segment_context', ['total_visible_entries', 'Full visible message count']]);
  const title = section === 'context' && asRecord(selected.items[0])?.kind === 'restarted'
    ? 'Selected context · Conversation restarted' : `Selected ${section}`;
  const sections = section === 'diagnostics' || section === 'message'
    ? [fields(`${title} — recorded coverage`, selected, ['total', 'position', 'returned', 'next']), { title, items: selected.items.map((item, index) => {
      const row = asRecord(item);
      return typeof row?.content_hex === 'string'
        ? { ...fields(`Partial JSON item ${index + 1} (not a complete observation)`, row, ['utf8_bytes', 'offset_bytes', 'next_offset_bytes', 'total_bytes']), content: row.content_hex }
        : content(`${title} ${index + 1}`, item)[0]!;
    }) }]
    : page(title, selected, section === 'context' ? ['kind', 'source_version', 'covered_through_message_id', 'summary_text', 'protected_prompts', 'required_model_facts', 'continuation'] : ['id', 'role', 'kind', 'timestamp', ['content', 'content', messageHasJsonContent], 'tool', 'tool_call_id', 'context_policy', 'round_id', 'message_index', 'block_index', 'links']);
  const diagnosticCoverage = section === 'diagnostics' ? [fields('Diagnostic selection scope (separate from page coverage)', r, ['scope', 'total_diagnostic_entries', 'selected_diagnostic_entries', 'omitted_earlier_diagnostic_entries', 'first_message_id', 'last_message_id', 'first_timestamp', 'last_timestamp', 'historical_segments_included', 'inherited_notices_included'])] : [];
  const origin = section === 'message' ? [fields(r?.entry_origin === 'carried_synthesized_notice' ? 'Carried synthesized notice — not original event metadata' : 'Exact entry origin', r, ['entry_origin', 'original_event_metadata'])] : [];
  const omissions = section === 'diagnostics' && typeof r?.omitted_earlier_diagnostic_entries === 'number' && r.omitted_earlier_diagnostic_entries > 0 ? `${r.omitted_earlier_diagnostic_entries} earlier diagnostics omitted` : '';
  const previews = section === 'diagnostics' && selected.items.some((item) => asRecord(item)?.preview_complete === false) ? 'Incomplete previews' : '';
  const tail = section === 'messages' && typeof r?.total_visible_entries === 'number' && selected.total < r.total_visible_entries
    ? `${r.total_visible_entries - selected.total} earlier messages omitted` : '';
  return observed('', [metadata, ...diagnosticCoverage, ...origin, ...sections], facts(count(selected, String(section)), collectionCoverage(selected), tail, omissions, previews));
}
function observation(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const key = ({ list_processes_tool: 'processes', list_agent_sessions: 'sessions', read_runtime_events: 'events', read_runtime_errors: 'errors', read_control_actions: 'actions' } as Facts)[ctx.name];
  const keys: readonly Field[] = ctx.name === 'list_processes_tool' ? ['id', 'status', 'evidence', 'command', 'cwd', 'exit_code', 'timed_out', 'started_at', 'ended_at', 'owner_kind', 'owner_id', 'card_id', 'session_id', 'logs']
    : ctx.name === 'list_agent_sessions' ? ['id', 'agent_name', 'session_scope', 'card_id', 'started_at', 'status', 'activity', 'compaction']
      : ctx.name === 'read_control_actions' ? ['id', 'actor', 'surface', 'action', 'target_kind', 'target_id', ['params_summary', 'params summary', () => true], 'safety_class', 'outcome', 'outcome_summary', 'error', 'created_at']
          : ['id', 'timestamp', 'kind', 'goal_id', 'card_id', 'phase', 'error_message', 'actionable_error', 'server', 'tool', 'success', 'duration_ms', 'error', 'actor', 'surface', 'result'];
  const items = asRecord(r?.[String(key)])?.items;
  const first = Array.isArray(items) ? asRecord(items[0]) : null;
  const salient = first?.error_message ?? first?.error;
  const runtimeStatus = str(asRecord(r?.runtimeSummary)?.status);
  const selection = r?.[String(key)];
  const total = key === 'actions' ? r?.returned : asRecord(selection)?.total;
  const primary = !key && runtimeStatus ? `Observed ${runtimeStatus}`
    : key === 'actions' && typeof total === 'number' ? `${total} ${total === 1 ? 'action' : 'actions'} returned`
    : key ? count(selection, String(key)) : '';
  const outcome = observationOutcome(ctx,
    key === 'processes' && primary ? `Observed ${primary}` : primary,
    collectionCoverage(selection),
    typeof total === 'number' && typeof r?.total_lines === 'number' && total < r.total_lines ? 'Partial tail coverage' : '',
    typeof r?.parse_errors === 'number' && r.parse_errors > 0 ? 'Parse errors recorded' : '');
  return observed(str(salient), [fields('Recorded observation (not a live monitor)', r, ['runtimeSummary', 'runtime', 'runningProcesses', 'statusCounts', 'counts', 'session', 'ownership', 'segment_version', 'segment_id', 'section', 'has_segment_context', ['total_visible_entries', 'Full visible message count'], ['total_lines', 'Full line count'], 'returned', 'parse_errors']), ...(key ? key === 'actions' ? list('Selected control actions', selection, keys) : page(key === 'processes' ? 'Processes — Recorded observation (not a live monitor)' : ctx.name.startsWith('read_') ? `Selected ${str(key)}` : str(key), selection, keys) : [])], outcome);
}
function notification(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const interruption = asRecord(r?.interruption);
  const outcome = facts(r?.queued === true ? 'Queued · Delivery not reported' : r?.queued === false ? 'Queue refused' : 'Queue status not reported', interruption?.status ? `Interruption ${str(interruption.status)}` : '');
  return observed(str(interruption?.reason ?? r?.reason), [fields('Submission', r, ['queued', 'card_id', 'body', 'notification_id', 'reason', 'status']), fields('Interruption (not a delivery receipt)', interruption, ['status', 'reason', 'stopped_card_ids'])], outcome, cardPart(r?.card_id));
}
function control(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const outcome = ctx.name === 'restart_server' ? r?.restart === 'confirmation_required' ? 'Confirmation required' : r?.restart ? 'Restart requested · completion not reported' : 'Restart disposition not reported' : ctx.name === 'stop_project' && r?.contained === false ? 'Stopped · Not contained' : r?.status ? `Observed ${str(r.status)}` : undefined;
  const state = ctx.name === 'start_project' && r?.started === true ? facts('Project started', r.stopped === true ? 'Subsequently stopped' : '', r.contained === false ? 'Not contained' : '') : outcome;
  return observed(str(r?.error), [fields('Recorded control response', r, ['status', 'runtime', 'runtime_status', 'started', 'stopped', 'contained', 'refusal', 'error', 'restart', 'confirmationMessage'])], state);
}
function webfetch(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  if (r?.code !== undefined) return recordResult(r);
  const write = asRecord(r?.write);
  const saved = asRecord(write?.data);
  const mutation = saved ? write?.kind === 'record' ? recordResult(saved) : fileMutation({ ...ctx, name: 'write', dataRecord: saved }) : null;
  const link = webfetchContentPart(r?.content_url);
  const outcome = observationOutcome(ctx, typeof r?.status === 'number' ? `HTTP ${r.status}` : '',
    r?.metadata_only === true ? 'Metadata only' : '', r?.binary === true ? 'Binary content omitted' : '',
    r?.fetch_truncated === true ? 'Fetch truncated' : '', r?.head_complete === false ? 'Text head incomplete' : '', mutation?.outcome ?? '');
  return observed('', [fields('Fetch metadata and recorded coverage', r, ['redacted_url', 'status', 'headers', 'metadata_only', 'kind', 'binary', 'bytes', 'saved_as', 'head_utf8_bytes', 'redacted_text_utf8_bytes', 'fetched_text_utf8_bytes', 'head_complete', 'fetch_truncated', 'content_url']), ...content('Recorded text head', r?.head), ...(link ? [{ title: 'Returned text artifact', fields: [{ label: 'Files', parts: [link] }] }] : []), ...(mutation ? [{ title: `Save effect — ${str(write?.kind)}`, items: mutation.sections }] : [])], outcome, textPart(urlLabel(r?.redacted_url)));
}

const pathTarget = (a: Facts) => summaryPathParts(a.path);
const cardTarget = (a: Facts) => cardPart(a.card_id ?? a.cardId ?? a.id);
function scopedQuery(pattern: unknown, scope: unknown): InlinePart[] {
  return compoundTarget(pattern, summaryPathParts(scope, 21));
}
function compoundTarget(value: unknown, scope: InlinePart[]): InlinePart[] {
  const label = oneLine(value, scope.length ? 24 : 48);
  if (!label || !scope.length) return label ? textPart(label) : scope;
  return [...textPart(label), ...textPart(' · '), ...scope.map(part =>
    part.kind === 'text' ? { ...part, text: pathLabel(part.text, 21) } : part)];
}
function search(ctx: ResultPresenterContext): ResultPresenterResult {
  const r = ctx.dataRecord;
  const matches = r?.matches;
  const sections = ctx.name === 'glob' ? page('Matching paths', matches, [], true)
    : [fields('Search coverage', r, ['content_truncated', 'max_line_chars']), ...page('Matches', matches, ['path', 'line', 'preview'])];
  return observed('', sections, observationOutcome(ctx, count(matches, 'matches'), collectionCoverage(matches),
    r?.content_truncated === true ? 'Line content truncated' : ''));
}
function deletionTarget(value: unknown): InlinePart[] {
  return textPart(Array.isArray(value) ? `${value.length} roots${value.length ? ` · ${str(value[0])}` : ''}` : 'No targets supplied');
}
function navigationTarget(a: Facts): InlinePart[] {
  const target = asRecord(a.target);
  return textPart([str(target?.kind), str(target?.id), str(target?.refinement)].filter(Boolean).join(' · '));
}
function navigationResult(ctx: ResultPresenterContext): ResultPresenterResult {
  if (ctx.envelope.success !== true) return observed('', []);
  const parsed = workspaceNavigationIntentSchema.safeParse(ctx.data);
  if (!parsed.success || parsed.data.intent !== ctx.name) return observed('', [], 'Presentation unavailable');
  const section = parsed.data.intent === 'navigate_workspace'
    ? fields('Published navigation intent', parsed.data, ['intent', 'target'])
    : fields('Navigation publication', parsed.data, ['intent']);
  return observed('', [section], 'Navigation intent published · Browser receipt not reported');
}
function observedSourceMemberships(value: unknown): SemanticSection[] {
  if (!Array.isArray(value)) return [];
  return [{ title: 'Read original source', items: value.map((value) => {
    const member = asRecord(value);
    const path = member?.path;
    // Only this known result field offers a project-source preview. Generic
    // historical path strings keep their existing text/virtual-file semantics.
    const projectRelative = typeof path === 'string' && !path.includes(':') && !path.includes('\\')
      && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
    return { title: 'Current source', fields: [
      { label: 'collection', parts: textPart(member?.collection) },
      { label: 'path', parts: projectRelative ? [{ kind: 'source-file' as const, path }] : textPart(path) },
    ] };
  }) }];
}
const queryKeys = ['position', 'response_bytes', 'section', 'version', 'from_version', 'to_version', 'byte_offset', 'limit', 'since', 'kind', 'status', 'cardId', 'session_id', 'last_n', 'record_name', 'rootId', 'depth', 'type', 'parent'] as const;
const qualityPresenter: ToolPresenter = {
  action: 'Analyze configured source',
  call: request('quality analysis', [], () => textPart('Operator-bound scope')),
  result: (ctx) => observed(str(ctx.dataRecord?.outcome), [
    fields('Analysis identity', ctx.dataRecord, ['operation', 'contract_version', 'invocation_id', 'outcome', 'summary']),
    ...content('Finding counts and coverage', ctx.dataRecord?.values),
    ...content('Bounded report — omissions and scope limits', ctx.dataRecord?.report),
    ...list('Mutable work artifacts — not accepted history', ctx.dataRecord?.artifacts, ['path', 'size_bytes']),
  ], 'Analysis evidence · not acceptance'),
};
export const TOOL_PRESENTERS: Readonly<Record<string, ToolPresenter>> = {
  code_quality_javascript_eslint: qualityPresenter,
  code_quality_typescript_eslint: qualityPresenter,
  code_quality_python_ruff: qualityPresenter,
  list_observed_collections: {
    action: 'Discover observed sources',
    call: request('observed collections', [], () => textPart('Configured source views')),
    result: (ctx) => !success(ctx) ? { headline: [], sections: [] } : observed('', [
      ...list('Source views', ctx.dataRecord?.collections, ['name', 'purpose', 'kind', 'queryability', 'coverage', 'limitations']),
      ...content('Non-exhaustive coverage', ctx.dataRecord?.coverage),
    ], facts('Advisory observation', count(ctx.dataRecord?.collections, 'source views'))),
  },
  query_observed_collections: {
    action: 'Query observed sources',
    call: request('source query', ['collections', 'intent', 'limit'], (a) => textPart(a.query), ['query']),
    result: (ctx) => !success(ctx) ? { headline: [], sections: [] } : observed('', [
      ...list('Selected views', ctx.dataRecord?.collections, ['name', 'queryability', 'coverage', 'limitations']),
      ...content('Non-exhaustive coverage', ctx.dataRecord?.coverage),
      ...(Array.isArray(ctx.dataRecord?.hits) ? ctx.dataRecord.hits.flatMap((value) => {
        const hit = asRecord(value);
        if (!hit) return [];
        return [fields('Observed reference — not a definition claim', hit, ['rank', 'channels', 'transformed', 'excerpt_truncated', 'location']),
          ...observedSourceMemberships(hit.memberships), ...content('Attributable excerpt', hit.excerpt)];
      }) : []),
    ], facts('Advisory observation · inspect originals', count(ctx.dataRecord?.hits, 'references'))),
  },
  run_command: { action: 'Run command', call: (a) => {
    const rendered = request('command', ['cwd', 'wait', 'timeout_ms'], (v) => textPart(v.command, 48))(a);
    if (a.cwd === undefined) rendered.sections[0].fields!.push({ label: 'cwd', parts: textPart('Project workspace default') });
    if (a.command !== undefined) rendered.sections.push({
      title: 'command', content: valueText(a.command), language: typeof a.command === 'string' ? 'shell' : 'json',
    });
    return rendered;
  }, result: processResult },
  wait_process: { action: 'Wait for process', call: request('wait', ['process_id', 'timeout_ms'], (a) => textPart(a.process_id)), result: processResult },
  kill_process: { action: 'Signal process', call: request('signal', ['process_id'], (a) => textPart(a.process_id)), result: processResult },
  read: { action: 'Read', call: request('read', ['path', 'read_mode', 'metadata_only', 'position', 'response_bytes'], pathTarget), result: readResult },
  resolve_workspace_url: workspaceResolutionPresenter,
  view_image: { action: 'Inspect image', call: (a) => ({ headline: textPart(pathLabel(a.path)), sections: [{ title: 'Requested image inspection', fields: [{ label: 'path', parts: textPart(a.path) }, { label: 'max dimension', parts: textPart(a.max_dimension === undefined ? 'Local default 1600' : a.max_dimension) }] }] }), result: (ctx) => {
    if (ctx.envelope.success === false) return observed('', [], 'Image snapshot not recorded');
    const r = ctx.dataRecord;
    const dimensions = asRecord(r?.sent_dimensions);
    const sent = typeof dimensions?.width === 'number' && typeof dimensions.height === 'number'
      ? `sent ${dimensions.width} × ${dimensions.height}` : '';
    return observed(sent, [fields('Recorded image snapshot (metadata only)', r, ['source_path', 'source_dimensions', 'oriented_dimensions', 'sent_dimensions', 'orientation_applied', 'resized', 'scale', 'max_dimension'])], observationOutcome(ctx, sent ? 'Image snapshot recorded' : ''), textPart(pathLabel(r?.source_path)));
  } },
  glob: { action: 'Find paths', call: request('glob', ['directory', 'pattern', 'position', 'max_results', 'response_bytes'], (a) => scopedQuery(a.pattern, a.directory)), result: search },
  grep: { action: 'Search text', call: request('grep', ['path', 'pattern', 'include', 'position', 'max_results', 'response_bytes'], (a) => scopedQuery(a.pattern, a.path)), result: search },
  write: { action: 'Write', call: request('write', ['path'], pathTarget, [['content', 'Supplied content']]), result: fileMutation },
  edit: { action: 'Replace text', call: request('replacement (not a full before/after snapshot)', ['path', 'replace_all'], pathTarget, [['old_string', 'Supplied old string'], ['new_string', 'Supplied new string']]), result: fileMutation },
  apply_patch: { action: 'Apply patch', call: request('patch', [], () => textPart('Project files'), [['patch', 'Full supplied patch']]), result: fileMutation },
  create_card: { action: 'Create card', call: request('card creation', ['title', 'type', 'parent'], (a) => textPart(a.title, 48), [['bootstrap_content', 'Bootstrap content']]), result: cardMutation },
  edit_card: { action: 'Edit card', call: request('card edit', ['card_id', 'title'], cardTarget), result: cardMutation },
  reopen_card: { action: 'Reopen card', call: request('reopen', ['card_id', 'cardId'], cardTarget), result: cardMutation },
  restart_child_conversation: { action: 'Restart child conversation', call: request('conversation restart', ['card_id', 'agent_name'], restartTarget), result: restartConversation },
  checkpoint_source: { action: 'Checkpoint source', call: request('private checkpoint', [], () => textPart('Current card source')), result: (ctx) => observed('', [fields('Private source selection', ctx.dataRecord, ['branch_ref', 'observed_tip'])], ctx.dataRecord?.outcome_unknown === true ? undefined : ctx.envelope.success === true ? 'Source checkpoint recorded · Not product acceptance' : 'Source checkpoint refused') },
  cancel_card: { action: 'Cancel card', call: request('cancel', ['card_id', 'cardId', 'reason'], cardTarget), result: cardMutation },
  delete_card: { action: 'Delete card roots', call: request('root deletion', ['ids'], (a) => deletionTarget(a.ids)), result: cardMutation },
  activate_card: { action: 'Activate child', call: request('activation', ['card_id'], cardTarget), result: cardMutation },
  queue_notification: { action: 'Queue notification', call: request('notice', ['card_id', 'kind', 'urgency'], cardTarget, [['body', 'Full notice body']]), result: notification },
  emit_result: { action: 'Submit node result', call: request('node result', ['outcome'], (a) => textPart(a.outcome), ['summary']), result: (ctx) => observed('', [fields('Recorded node admission', ctx.dataRecord, ['accepted', 'outcome', 'summary', 'status'])], ctx.dataRecord?.outcome_unknown === true ? undefined : ctx.envelope.success === true ? 'Node result accepted' : 'Node result rejected') },
  start_project: { action: 'Start project', call: request('start', []), result: control },
  pause_runtime: { action: 'Pause runtime', call: request('pause', []), result: control },
  resume_runtime: { action: 'Resume runtime', call: request('resume', []), result: control },
  stop_project: { action: 'Stop project', call: request('stop', []), result: control },
  restart_server: { action: 'Request server restart', call: request('restart', []), result: control },
  navigate_workspace: { action: 'Publish navigation', call: request('navigation intent', ['target'], navigationTarget), result: navigationResult },
  navigate_back: { action: 'Publish back navigation', call: request('back navigation', []), result: navigationResult },
  list_cards: { action: 'List cards', call: request('card query', [...queryKeys, 'statuses']), result: inspection },
  get_card: { action: 'Inspect card', call: request('card section', ['id', ...queryKeys], a => cardPart(a.id)), result: inspection },
  get_tree: { action: 'Inspect tree', call: request('tree query', queryKeys, (a) => cardPart(a.rootId)), result: inspection },
  list_card_versions: { action: 'List immutable versions', call: request('version catalog', ['card_id', ...queryKeys], cardTarget), result: inspection },
  get_card_version: { action: 'Read immutable card version', call: request('immutable version', ['card_id', ...queryKeys], cardTarget), result: inspection },
  diff_card_versions: { action: 'Compare immutable versions', call: request('version range', ['card_id', ...queryKeys], cardTarget), result: inspection },
  read_record_version: { action: 'Read accepted record version', call: request('accepted source version', ['card_id', ...queryKeys], (a) => compoundTarget(a.record_name, cardPart(a.card_id))), result: inspection },
  get_status: { action: 'Observe status', call: request('status', []), result: observation },
  list_processes_tool: { action: 'Observe processes', call: request('process query', queryKeys), result: observation },
  list_agent_sessions: { action: 'Observe sessions', call: request('session query', queryKeys), result: observation },
  read_agent_session: { action: 'Read selected session', call: request('session section', [...queryKeys, 'message_id'], (a) => textPart(a.session_id)), result: agentSession },
  read_runtime_events: { action: 'Read event tail', call: request('selected newest events', queryKeys), result: observation },
  read_runtime_errors: { action: 'Read error tail', call: request('selected newest errors', queryKeys), result: observation },
  read_control_actions: { action: 'Read control audit tail', call: request('selected control actions', queryKeys), result: observation },
  websearch: { action: 'Search web', call: request('search', ['query', 'max_results'], (a) => textPart(a.query, 48)), result: (ctx) => observed('', [fields('Search query', ctx.dataRecord, ['query']), ...list('Search results', ctx.dataRecord?.results, ['title', 'url', 'snippet'])], observationOutcome(ctx, count(ctx.dataRecord?.results, 'search results'))) },
  webfetch: { action: 'Fetch URL', call: request('fetch', ['url', 'metadata_only', 'read_mode', 'save_as', 'max_bytes', 'max_inline_bytes'], (a) => textPart(urlLabel(a.url))), result: webfetch },
  skill: { action: 'Load / list skills', call: request('skill', ['name'], (a) => textPart(a.name ?? 'Available skills')), result: (ctx) => observed('', [...list('Available skills', ctx.dataRecord?.skills, ['name', 'description']), ...content('Skill name', ctx.dataRecord?.skill_name), ...content('Skill instructions', ctx.dataRecord?.skill_content)], observationOutcome(ctx, success(ctx) && typeof ctx.dataRecord?.skill_content === 'string' ? 'Instructions returned' : count(ctx.dataRecord?.skills, 'skills')), textPart(ctx.dataRecord?.skill_name)) },
  show_config: { action: 'Inspect projected config', call: request('config inspection', []), result: (ctx) => { const config = asRecord(ctx.dataRecord?.config); return observed('', [fields('Server settings', asRecord(config?.server), ['host', 'port']), fields('Agent / workflow configuration', config, ['agents', 'analyst_agent', 'oversight', 'card_types']), fields('Model routing', asRecord(config?.models), ['routes', 'profiles', 'equivalents', 'failover']), fields('Projected providers / MCP', config, ['providers', 'mcpServers']), fields('Compaction settings', asRecord(config?.compaction), ['enabled', 'context_utilization_fraction', 'trigger_fraction', 'tail_fraction', 'snap', 'summarizer_candidate'])], observationOutcome(ctx, success(ctx) && config ? 'Configuration returned' : '')); } },
  reconfigure: { action: 'Request config change', call: request('config action', ['action', 'agent', 'model_route', 'for_model', 'ordered_failover_models', 'key', 'value'], (a) => textPart([oneLine(a.action, 28), oneLine(a.agent ?? a.model_route ?? a.key ?? '', 17)].filter(Boolean).join(' · '))), result: (ctx) => observed('', [fields('Recorded configuration action', ctx.dataRecord, ['applied', 'requires_restart', 'action', 'agent', 'model_route', 'for_model', 'ordered_failover_models', 'key', 'value'])], ctx.dataRecord?.applied === true ? `Action applied${ctx.dataRecord.requires_restart === true ? ' · Requires restart' : ''}` : ctx.dataRecord?.requires_restart === true ? 'Requires restart' : 'Action outcome not reported', textPart(ctx.dataRecord?.action)) },
  mcp_tool_call: { action: 'Invoke MCP tool', call: request('MCP invocation', ['serverName', 'bindingId', 'catalogId', 'toolName', 'max_dimension'], (a) => textPart(`${str(a.serverName)}/${str(a.toolName)}`), [['args', 'Safe MCP arguments']]), result: (ctx) => observed('', [...content('MCP envelope metadata (effects opaque)', ctx.dataRecord?.result), ...content('MCP native block metadata', ctx.dataRecord?.native_content), ...list('MCP image capture metadata', ctx.dataRecord?.images, ['content_index', 'source_dimensions', 'oriented_dimensions', 'sent_dimensions', 'orientation_applied', 'resized', 'scale', 'max_dimension']), ...content('MCP diagnostic content', ctx.dataRecord?.content)], 'Effects opaque') },
  mcp_server_control: { action: 'Control MCP server', call: request('MCP server control', ['serverName', 'action'], (a) => textPart(str(a.serverName))), result: (ctx) => observed('', [fields('Recorded MCP lifecycle outcome', ctx.dataRecord, ['serverName', 'status', 'toolCount'])], ctx.dataRecord?.status === 'running' ? 'Server ready' : ctx.dataRecord?.status === 'stopped' ? 'Server stopped · Context may be lost' : 'Outcome not reported') },
  mcp_tools: { action: 'Discover MCP tools', call: request('MCP discovery', ['serverName', 'toolName'], (a) => textPart(str(a.serverName))), result: (ctx) => observed('', [fields('Recorded MCP discovery', ctx.dataRecord, ['serverName', 'bindingId', 'catalogId']), ...list('Discovered tools', ctx.dataRecord?.tools, ['name', 'description', 'inputSchema'])], count(ctx.dataRecord?.tools, 'tools')) },
  mcp_catalog_refresh: { action: 'Refresh MCP catalog', call: request('MCP catalog refresh', ['serverName', 'bindingId'], (a) => textPart(str(a.serverName))), result: (ctx) => {
    const r = ctx.dataRecord;
    const known = ctx.envelope.success === true && r?.outcome_unknown !== true
      && typeof r?.serverName === 'string' && r.serverName.length > 0
      && typeof r.bindingId === 'string' && r.bindingId.length > 0
      && typeof r.catalogId === 'string' && r.catalogId.length > 0
      && typeof r.toolCount === 'number' && Number.isInteger(r.toolCount) && r.toolCount >= 0;
    return observed('', [fields('Recorded MCP catalog refresh (not live readiness)', r, ['serverName', 'bindingId', 'catalogId', 'toolCount'])], known ? 'Refresh recorded' : undefined);
  } },
  mcp_servers: { action: 'Observe MCP servers', call: request('MCP observation', ['serverName'], a => textPart(a.serverName ?? 'All servers')), result: (ctx) => observed('', list('MCP owners', ctx.dataRecord?.servers, ['name', 'transport', 'status', 'definitionSource', 'policy', 'ready', 'containment', 'failureReason', 'containmentBoundary', 'availableActions', 'processId', 'bindingId', 'toolCount']), observationOutcome(ctx, count(ctx.dataRecord?.servers, 'servers'))) },
  mcp_server_register: { action: 'Register MCP connection', call: request('MCP registration', ['serverName'], (a) => textPart(str(a.serverName)), [['connection', 'Safe connection definition'], ['policy', 'Explicit access policy']]), result: (ctx) => {
    const r = ctx.dataRecord;
    const recorded = typeof r?.serverName === 'string' && r.serverName.length > 0 && r.registered === true;
    return observed('', [fields('Definition publication', r, ['serverName', 'registered'])], recorded ? ctx.envelope.success === true && r.outcome_unknown !== true ? 'Definition recorded · not launched' : 'Definition recorded' : undefined);
  } },
  mcp_server_replace: { action: 'Replace MCP connection', call: request('MCP replacement', ['serverName'], (a) => textPart(str(a.serverName)), [['connection', 'Safe connection definition']]), result: (ctx) => observed('', [fields('Definition replacement', ctx.dataRecord, ['serverName', 'replaced', 'status'])], ctx.envelope.success === true && ctx.dataRecord?.outcome_unknown !== true && typeof ctx.dataRecord?.serverName === 'string' && ctx.dataRecord.serverName.length > 0 && ctx.dataRecord.replaced === true && ctx.dataRecord.status === 'stopped' ? 'Definition replaced · not launched' : undefined) },
  mcp_server_unregister: { action: 'Unregister MCP connection', call: request('MCP removal', ['serverName'], (a) => textPart(str(a.serverName))), result: (ctx) => {
    const r = ctx.dataRecord;
    const recorded = typeof r?.serverName === 'string' && r.serverName.length > 0 && r.unregistered === true;
    return observed('', [fields('Definition removal', r, ['serverName', 'unregistered', 'status'])], recorded ? 'Removal recorded' : undefined);
  } },
  mcp_server_set_scope: { action: 'Set MCP scope', call: request('MCP scope', ['serverName', 'policy'], (a) => textPart(str(a.serverName)), [['policy', 'Access policy']]), result: (ctx) => observed('', [fields('Scope publication', ctx.dataRecord, ['serverName', 'policy', 'updated'])], ctx.envelope.success === true && ctx.dataRecord?.outcome_unknown !== true && ctx.dataRecord?.updated === true && typeof ctx.dataRecord.serverName === 'string' && ctx.dataRecord.serverName.length > 0 && mcpAccessPolicySchema.safeParse(ctx.dataRecord.policy).success ? 'Scope updated · connection preserved' : undefined) },
};
export function getToolPresenter(name: string): ToolPresenter | undefined {
  return Object.hasOwn(TOOL_PRESENTERS, name) ? TOOL_PRESENTERS[name] : undefined;
}
