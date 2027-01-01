---
pageClass: task-map embedded-map
---

# Saivage v3 System Specification

This is the normative functional reference. It specifies current behavior, not
release news, installation compatibility or an operations recipe. The
[architecture](../architecture/system-architecture.md) explains owners;
the [runbook](../runbook/) owns procedures; the
[UI needs](operator-ui-needs.md) and [presentation contracts](operator-ui-contracts.md)
own the operator experience. Historical source applicability belongs to the
[durable format reference](../architecture/durable-format-changes.md).

## Product and trust boundary

Saivage's purpose is autonomous software development: after configuration,
objective/acceptance preparation and explicit Run, configured agents carry out
software work represented by cards in one target project. Reducing routine human
supervision is an aim, not a guarantee of completion, correctness or minimal
intervention. Configured acceptance and the owner's required decisions remain
distinct; the contracts below define both execution authority and its limits.
The runtime is the sole dispatcher. Its server provides Analyst interaction,
card/session/file/evidence inspection and process-local controls. A notification
queue is private delivery state, not an ordinary card-query surface.

Deployment must provide external isolation, normally an LXC container; Saivage
neither creates nor verifies it. In-container agents are trusted and can run as
root. Workflow/tool admission preserves ordinary correctness, prevents likely
accidents and maintains explicit API boundaries; it is not malicious-root
containment. External authentication and outbound secret non-disclosure remain
mandatory boundaries. Persistence is loss-tolerant, including authoritative state;
no UI, log, backup or readiness observation promises losslessness or complete effects.

Default Lean roles are configured responsibilities, not a hard-coded privilege system:

| Default agent | Card tools and scope | Record write scopes | Creation |
| --- | --- | --- | --- |
| Analyst | `create_card`, `reopen_card`, `cancel_card`, `delete_card`: all; root `start_project`; no `activate_card`/`edit_card` | all: `brief.md` | selected parent + type permissions |
| Oversight | Observation and advice; no lifecycle/structure tools | none | unavailable |
| Planner | No card lifecycle/structure tools | self: `plan.md` | unavailable |
| Design Reviewer | No card lifecycle/structure tools | self: `design-review.md` | unavailable |
| Manager | create: self; edit/cancel/activate/reopen/`restart_child_conversation`: children; no delete | self: `status.md`; children: `brief.md` | selected self + type permissions |
| Acceptance Reviewer | No card lifecycle/structure tools | self: `review.md` | unavailable |
| Executor | No card lifecycle/structure tools | self: `status.md` | unavailable |

The compiled `create_card` grant intersects the parent's permitted types;
it grants neither reopening nor activation. Reviewer/Executor settle configured
outcomes rather than dispatching children. Configured names remain identities.

### Find the owning contract

- **Who can act?**
  [Analyst operations](#analyst-operations-and-external-clients) · [Caller-aware admission](#caller-aware-operation-admission)
- **How is work accepted?**
  [Workflow engine](#workflow-engine) · [Actions](#workflow-actions-and-execution-evidence) · [Configuration and shipped policies](#workflow-configuration-and-shipped-policies)
- **How is execution controlled?**
  [Startup and Run recovery](#startup-and-run-recovery) · [Notifications](#notifications-and-reviewer-arbitration) · [Activation](#activation-admission-outcomes-and-cancellation) · [Runtime controls](#runtime-controls-and-application-containment)
- **What can tools inspect?**
  [Command and workspace tools](#command-and-workspace-tools) · [Image observations](#explicit-image-observations) · [Outbound MCP](#outbound-mcp-connections-and-tools)
- **What do integrations establish?**
  [Native Git](#native-git-source-facts) · [Quality](#configured-quality-tools) · [Observed collections](#advisory-observed-source-collections) · [MCP lifecycle](#discovery-and-retained-connection-lifecycle)
- **What context survives?**
  [Conversations and instruction evidence](#conversations-and-instruction-evidence) · [Provider context](#provider-context-and-preparation) · [Compaction and exact admission](#compaction-construction-and-exact-provider-admission)
- **What does Files select?**
  [Admission](#files-admission) · [Virtual paths and versions](#virtual-files-and-record-selections) · [Authored records](#authored-records-and-current-selections)
- **What survives a mutation?**
  [Card identity and lifecycle](#card-identity-and-lifecycle) · [History and membership](#card-history-membership-and-publication) · [Transition kinds](#exact-card-history-vocabulary)
- **What can GC remove?**
  [Selection](#work-gc-selection-and-deletion) · [POST and result](#work-gc-request-and-result) · [GET status](#online-work-gc-status) · [Implementation](../architecture/system-architecture.md#work-gc-ownership) · [Procedure](../runbook/work-gc.md)
- **What happens after failure?**
  [Direct file persistence](#direct-file-persistence) · [Repair, reset and adoption](#repair-reset-and-adoption) · [Fatal publication](#publication-outcome-unknown-fatal-boundary)
- **What can operators observe?**
  [Lifecycle exclusion and CLI](#lifecycle-exclusion-and-cli) · [Operator API admission](#operator-api-admission-and-response-contracts) · [Safe projections](#api-and-safe-operator-projection) · [Project Oversight](#project-oversight)
- **How long does a browser observation last?**
  [Subscription leases](../architecture/system-architecture.md#subscription-leases) · [Cockpit and System](../architecture/system-architecture.md#cockpit-and-system-lifetimes) · [Files routing](../architecture/system-architecture.md#files-routing-and-store)
- **How should evidence appear?**
  - Native source: [need](operator-ui-needs.md#native-source-ownership) · [presentation](operator-ui-contracts.md#native-source-presentation)
  - Quality: [need](operator-ui-needs.md#quality-evidence) · [presentation](operator-ui-contracts.md#quality-evidence-presentation)
  - Observations: [need](operator-ui-needs.md#observed-source-evidence) · [presentation](operator-ui-contracts.md#observed-evidence-presentation)
- **Which checks cover a change?**
  [Select a profile](../validation.md#select-a-profile)

## Initial publication and commissioning

Initial publication is lifecycle-excluded and creates configured root conversations
and the required Analyst index before selecting the root card. The explicitly
provisioned opt-in native Git path
commissions only a fresh private root ref from clean explicit delivery, without
checkout, commit, activation or Run. Completed source facts and truthful bootstrap
execution evidence precede the initial head. Retained roots must match the selected
ON/OFF policy; partial initialization and private-ref collisions refuse without
replay/adoption. Native reset qualifies clean delivery and unused provisioning
before deleting any generated state, and never deletes or reuses target Git refs.

## Native Git source facts

Immutable card format 8 requires nullable native Git source facts on every ordinary
and tombstone payload. OFF cards, newly created children and synthetic repair cards
start with null facts; the commissioned ON initial root selects completed source facts.
Runtime source publication records completed private/parent selections, original
correction history and partial-source snapshots separately; it is not approval,
source adoption, a resumable job or a promise of preservation after interruption.
Root policy binding and private ownership remain fixed once established. A native
entry refusal may have the truthful runtime-owned `git-workflow-blocked` result,
without pretending to be an agent/action outcome. Native ON execution requires
explicit provisioning, successful commissioning and eligible compiled configuration.
See [initial publication](#initial-publication-and-commissioning) and
[native execution and source settlement](#native-execution-and-source-settlement).

Workflow7 structurally compiles ON correction as the configured card Executor in
the same state table, with `git-correction` purpose and source_ready/blocked/failed
results. Only native ownership may enter it and return to the saved ordinary entry
after verification. It has no product DONE route, mandatory diagnostic output or
product approval. Named agent sessions are reused/deduplicated, including on root
and aggregate cards. OFF same-name authored nodes retain ordinary product meaning.
The runtime compiler/binder admits only configurations satisfying native eligibility.

## Configured quality tools

Optional quality tools bind each selected policy agent to operator-provisioned
JavaScript ESLint, typed TypeScript ESLint or Python Ruff configuration. Strict
empty requests cannot replace code or scope. Card, global and externally authorized
Analyst callers share the compiled action interpreter and ordinary process ownership;
tool calls create no card execution history or accepted action-output records.
Findings are successful analysis evidence, not transport failure or acceptance.

## Advisory observed source collections

Optional strict logical definitions expose `list_observed_collections({})` and
`query_observed_collections({collections,query,intent?,limit?})`. Shipped Analyst,
Planner, Executor and Reviewer grants include both; custom role/node ceilings
still apply. Oversight gains no grant. Internal and external Analyst use the same
configured operation surface; external-only mode needs no model actor or internal
conversation. External receipts remain body-free.

The logical input remains v1. With nonempty definitions, Saivage requires a
separate, strict private v2 deployment descriptor. Optional offline preparation
verifies pinned model files and records the canonical executable path and
descriptive provenance. It does not verify executable bytes, functionally
qualify the build, or adopt it. Deployment requires separate external functional
qualification and authorized adoption. A different native build requires a new
bundle and a fresh native data base even if path and provenance are unchanged.

The deployment starts one native XERJ watcher per disjoint adopted root. Native
initial/event-driven ingestion elects datasets; Saivage only reads bounded catalog,
mapping and query responses. Querying never refreshes or waits for ingestion.
List reports available/initializing/unavailable with incomplete/unknown coverage;
empty catalog is not proof of completely indexed emptiness. Neural fields may be
absent even for useful small code/docs/skills. Missing neural fields are distinct
from failed neural queries; lexical success can survive a neural failure.
Any usable destination can make a collection available; metadata loss elsewhere
remains explicit in collection and query limitations with unknown collection
coverage, independent of destination order.

If catalog discovery succeeds but finds no destination for the selected roots,
the query succeeds with no hits, initializing collections and unknown coverage.
If it finds any destination, the query fails unless a lexical or neural search
succeeds on at least one destination. The query therefore fails if no search
can run because mappings are unavailable or lack supported fields.
A successful search counts even if it returns no candidates or filtering removes
them all. Other channels can fail without invalidating that partial result.

The query tool accepts four fields. All ranges are inclusive.

- `collections` (required): 1–8 distinct configured collection names.
- `query` (required): nonempty text, 1–4,096 UTF-8 bytes.
- `intent`: `balanced` (default), `conceptual` or `identifier`.
- `limit`: the maximum number of hits requested, an integer from 1 to 50
  (default 20). Fewer hits may be returned.

The offered tool definition describes these constraints and defaults. Saivage
validates the arguments before execution. For duplicate names or an oversized
query, internal callers receive a field-specific explanation; authenticated
external Analyst MCP callers receive a generic `InvalidParams` error. A validly
formed but unconfigured name instead fails during retrieval.

One 15-second deadline covers metadata and searches across at most 32 destinations.
Each destination's lexical and neural searches draw in that order from a shared
1,600-candidate budget. Each search can request up to 200 candidates or the
remaining budget, whichever is smaller. On success, each returned candidate
counts before filtering or fusion, including duplicates and appearances in both
channels. An empty success uses no slots. A failed search consumes its full
allocation and contributes no hits, even if an earlier neural field returned rows.

`coverage.candidate_limit_reached` is true if a successful search fills any
individual request, if its allocation is too small to query every selected
neural field, or if exhaustion skips an eligible channel. The flag does not
mean that all 1,600 candidates were used or that more matches exist.

Native bodies are capped at 8 MiB. Admitted excerpts are clipped directly at
2,048 UTF-8 bytes. Each successful list or query tool result fits within 32 KiB
of UTF-8 JSON after escaping. Even with no hits, `coverage.output_truncated`
can be true because collection purposes were shortened. Results disclose
failed/unavailable channels, candidate limits and postfilter starvation, always
with `exhaustive:false`. Scores are ordinal fusion inputs only, not public confidence.

Each native candidate has one shared body. If its representative `ax_path` or any
bounded supplied `ax_paths` attribution identifies a protected raw source, the
selected config, the physical card tree, or a reserved publication-shaped name,
the whole candidate is omitted before member filtering, including when exact
metadata resolves an attribution to such a source. An ordinary permitted member
does not release that body. An independently attributed ordinary candidate is
not suppressed because its text happens to be identical. This omission is
postfilter loss, not output truncation. Surviving excerpts report `transformed:false`;
`excerpt_truncated` reports clipping, not fidelity to an original source file.
Each result admits paths through the caller's ordinary reader authority and
current path metadata. Only attributable string excerpts elected in `impl`→`body`→`text`
order and permitted same-content aliases survive. This includes native short-line
documentation windows, not arbitrary inferred columns. Joined/capped windows are
not byte-exact source slices; coordinates are unavailable rather than inferred from a fresh
body reread. Returned references are not definition claims, instruction activation
or acceptance verdicts. Read originals and use read/grep/glob when useful. Stale
or missing observations do not prove original absence and are not agent indexing
chores. Native incomplete-walk/skip loss affects derived observations, not sources.
Cancellation stops the query only, not deployment-owned engine/watchers.

See [configuration](../reference/configuration.md#optional-observed-source-inputs)
and [explicit native adoption](../runbook/observed-collections.md). Source delivery
does not commission any existing instance.

## Explicit work garbage collection

Deletion is irreversible. Preview first; a separately authorized delete
repeats inventory and selection from scratch. Neither a reference nor a
preview guarantees preservation. See the [operator procedure](../runbook/work-gc.md),
[retention rules](#work-gc-retention-and-matching), [final selection](#work-gc-selection-and-deletion),
[POST result](#work-gc-request-and-result) and [CLI output](#work-gc-cli-and-offline-output).

### Work GC exclusion

Online reservation precedes project-wide inventory; execution can continue
during inventory. The private hold follows inventory. Offline inventory instead
requires a missing lifecycle lock and acquisition of that lock under confirmed
writer exclusion. Dead, malformed or indeterminate locks do not permit takeover.
The exact confirmation `GC OFFLINE QUIESCENT <canonical-project-root>` covers
stopped service, excluded restarts and continued quiescence of all writers.
Missing lock alone proves none of this. A mistake can destroy needed data.

During explicit work-GC maintenance, new internal/external Analyst submissions
receive a temporary busy refusal; already accepted work finishes naturally before
collection. Project Pause still gates the provider frontier rather than freezing
filesystem writers. The private maintenance hold also excludes Start/Resume from
every caller, waits for actual parking or genuinely stopped execution and accepted
owners, and refuses unresolved transitions, native sourceTask ownership or MCP
activity. Stopped collection creates no Run, activation or gate waiter; native global
source-write guards still reject under the hold. Read-only views remain available.
Stop/server close/restart cancels maintenance and prevents automatic resume. An
ordinary Pause removes GC's resume intent. Successful or ordinarily cancelled GC
may restore only its own pause of the same existing run, never create another Run.
Background processes of unknown footprint require retaining all affected work.

Natural Analyst settlement includes the actual tracked consumer's final projection
and delivery, the original producer result and the exact naturally closed turn
tracker. Caller response or an idle snapshot alone is insufficient. GC does not
close/join the reusable LLM session's lifetime admission or use shutdown disposal
to finish an accepted turn; failures refuse collection rather than becoming success.

### Work GC request and result

`runtime.gcWork` uses operator-session admission. Unlike the CLI, its strict
body **requires** `mode` (`dry_run` or `delete`). Optional `before` is an RFC3339
timestamp with zone. `min_file_bytes` (per-file floor) and `target_bytes`
(remaining accounted bytes) are optional nonnegative safe integers. Unknown keys
fail. The separate [status GET](#online-work-gc-status) requires bearer mode.
Duplicate or held ingress returns 409
`{error:'WorkGcBusy',message:'Work garbage collection is busy.'}`.

`POST /api/runtime/gc-work` HTTP 200 is a strict `application/x-ndjson` stream, not a
JSON-200 response: zero or more `{type:'progress',progress:...}` observations,
then exactly one `{type:'result',response:...}` last, newline terminated and EOF.
Frames are at most 16 KiB including newline; responses are no-store/nosniff.
Pre-admission auth/input/busy errors remain JSON 401/400/409, ordinary pre-stream
internal errors safe JSON 500; post-header failure leaves incomplete transport.
Only valid terminal response plus EOF establishes the reported outcome, not HTTP
200 or any snapshot. CLI and server must adopt matching contracts; there is
no old encoding fallback. See [result interpretation](../runbook/work-gc.md#results-cancellation-and-restoration).
Progress is transient,
lossy, content/identity/path-free, monotonic elapsed milliseconds with optional
cumulative nonnegative safe-integer counters: `observed_count`,
`observed_logical_bytes`, `opaque_entries`, `inspected_cards`, `inspected_records`,
`inspected_sessions`, `candidates_processed`, `would_delete_count`,
`would_delete_logical_bytes`, `deleted_count`, `deleted_logical_bytes`.
Phases are `inventory`, online-only `settling`, `retention_marking`, `selection`;
phase changes emit immediately, loop-driven count observations at most once per
second. Inspection counters follow completed owner reads, candidate counts follow
classification, and deletion counters follow known successes. Omission is not
zero. No ETA, percentages, total-work denominators, heartbeat, completion phase or
physical-space claim is made.

Read the terminal `response` even on 200:

- `mode` identifies the request. `disposition` is `completed`, `interrupted`
  or `refused`. `reason` is `completed`, `cancelled`, `inventory_failed`,
  `operational_inputs_invalid`, `collection_failed`, `reference_scope_unresolved`
  or `maintenance_refused`. `restoration` reports `not_acquired`, `resumed`
  or `not_resumed`, not a promise about subsequent runtime state.
- `failure` is required and null for completion or cancellation; otherwise it
  contains only allowlisted original `{code,syscall}` (unknown code `unknown`,
  missing or unknown syscall null). No private messages, stacks or paths.
- `result` is required but nullable. Completion requires reason `completed` and
  a result; partial counts establish only known effects. A non-null result has
  matching `mode`, observed counts and logical bytes, opaque entries,
  `first_global_protection`, [retained counts](#work-gc-selection-and-deletion)
  (including `below_min_file_bytes` exactly when the floor was supplied),
  would-delete and deleted counts and bytes (the other mode's pair is zero),
  `expected_accounted_logical_bytes_remaining`, nullable `accounted_target_shortfall`
  and `whole_work_size_known:false`. A null result supplies no counts.
- `result.deletion_notices` is required exactly when `deleted_count > 0`,
  including partial deletion and empty files. `published` confirms publication
  for the known removals, not delivery or completion of GC. `failed` requires
  `interrupted`. A known publication failure alone gives `collection_failed`;
  preserve any earlier ordinary cause and cancellation precedence. No owner
  list or examples accompany this field. Server, CLI and browser must match.

Every POST progress snapshot, active GET status and non-null GC result requires nullable
`first_global_protection`. A non-null value is exactly `{reason, source}` with no
extra fields. `process_owner_uncertain` has `source: process_owner`;
`operational_root` has source `process_capture`, `unfinished_execution`,
`workflow_input` or `operational_input`. It records only
the first encountered sufficient global mark, not a ranked/unique cause or stable
ordering across collections. A null mark in progress or active status means none
observed yet; in a completed result it means none was established. Individual references can protect all
candidates with null. Partial results/progress do not certify completion, and
refusals with `result:null` gain no fabricated attribution. The fixed value contains
no paths, identities, tokens, excerpts, object keys, config values or error text.
It is sticky through throttled observations/phase changes and stored even without
an observer. CLI progress on stderr renders its reason/source explicitly, or
`first_global_protection=null`; the final response schema is unchanged in either
CLI output mode.

### Work GC CLI and offline output

`saivage gc-work` defaults to `--dry-run`; `--delete` is mutually exclusive
and starts a fresh irreversible collection. `--before`, `--min-file-bytes`
and `--target-bytes` select the corresponding [request filters](#work-gc-request-and-result).
CLI progress and offline disclosures/prompt use
stderr. Normal final stdout is one response JSON line, offline only after lock
release. Online transport loss produces no manufactured final response and never
authorizes replay.

The offline CLI alone accepts `--list-files` with default or explicit `--dry-run`
and any existing filters, never with `--delete`. After successful lock release
and prompt/signal cleanup, only a completed preview writes selected names to
stdout: one `.saivage/work`-relative path per LF-terminated line in selection
order, empty for zero. Literal backslashes are doubled; Unicode categories
`Cc`, `Cf`, `Zl` and `Zp` use lowercase `\u{hex}` escapes. The unchanged response
JSON is best effort on stderr, for completion only after checked stdout delivery.
Noncompleted collection exits unsuccessfully without names; interrupted or failed
list delivery exits unsuccessfully without completion JSON and may leave an
incomplete prefix. Exit zero establishes completed selection, successful release
and successful stdout writes, not stderr receipt, downstream consumption or durable
capture. Names are not an API field or a saved selection for deletion. See the
[offline listing procedure](../runbook/work-gc.md#list-selected-files-offline).

### Work GC retention and matching

Explicit [work GC](../runbook/work-gc.md) first inventories approved ordinary work
project-wide. Online execution can continue during inventory; the Supervisor
hold follows inventory. Offline collection uses the separately confirmed
lifecycle exclusion. When retention marking is needed,
it freshly consumes necessary canonical selections and marks explicit and recognized
inferred references before checking each candidate at use. Advisory sources are
current live card content, pending notification bodies, selected record
baseline/open draft/latest accepted content, current conversation effective summary,
retained protected instruction contents and semantic source-row payloads.
These include full top-level tool `guidance` once per current result, even
on failures, process results and repeats hidden from model requests. Malformed
guidance blocks collection; GC does not need the spans to mark advisory text.
Unfinished execution selections, retained process-owner captures and operational
dependencies protect work independently of content. Historical content, internal
observations and producer provenance alone do not protect attachments. Invalid
required evidence consumed by GC blocks collection; GC never repairs/truncates it. Unknown
ownership or surviving writer effects cause retention/refusal, not guessed safety.
Default and explicit previews, offline file listing and fresh deletion select only
regular files physically under a reached live card whose current status is exactly
`done` or `cancelled`. This includes `project` as a card. There is no wider mode.
Only eligible files without recognized protections can be removed;
directories, publication temporaries and canonical/attic/backup data remain untouched.
Content references, whether explicit/structured or inferred, can protect concrete
files or directory subtrees only within `.saivage/work/cards/<valid-card-id>/`.
Card roots and their reserved `tmp`/`processes` roots can bound searches but do
not blanket-retain their contents. Purpose directories such as `public`, `repos`
and `foo`, and specific descendants of `tmp` or `processes`, are concrete.
Global stash and capture artifacts receive no advisory protection, even from
current exact URLs or aliases. They are ineligible regardless of marks.
Operational inputs, unfinished selections and process-owner protections retain
their existing authority, including root-valued references. Commissioned Git
`source_roots` remain source filters, not unconditional directory selections.

Filesystem tool inputs retain the meaning of their producer slots; GC does not
rerun admission or change project-relative tool execution paths. For an advisory
mark it interprets relative native addresses from those slots on the same bases
as other content. A whole native address is literal, even with `*` or `?`;
exact locators are decoded once, and logical record addresses do not select
work files. An explicit filesystem `grep.path` can protect a concrete in-card
file or subtree even if `include` or the content regex returns no matches. An omitted
`grep.path` provides no mark and `grep.pattern` is not a path reference.
`glob.directory` alone supplies no subtree mark; an explicit file there can
protect that file. GC can bound an advisory directory independently of whether
the tool accepts that spelling.

A whole canonical `cardwork:///` address in a structured content `pattern` or
a filesystem `glob` call's `pattern` is an exact suggestion, independent of
the match scope. A logical `record:///` glob call contributes neither a work
matcher nor an exact mark from its `pattern`. `cardwork:///card-n/public/case%3F.ts`
names `case?.ts`, `case%2A.ts` names `case*.ts`, and `case%253F.ts` names
`case%3F.ts` in the same directory. For a wildcard, pair `directory: "cardwork:///card-n/public"`
with a separate relative `pattern: "case?.ts"`. An unresolvable whole cardwork
suggestion is not retried as a pattern or partial path.

Prose admits complete slash-bearing native paths or supported locators, including
in quotes, backticks and Markdown destinations. A bare filename or naked wildcard
is not a prose reference. Structured whole path values can contain basenames;
structured `pattern` and same-line quoted `directory`/`pattern` pairs can supply
matchers. A quoted group pairs only with one of each assignment, in either order,
using double, single or backtick delimiters; double-quoted JSON escapes are decoded.
Groups spanning lines or with ambiguous directories do not establish a pair.
Non-filesystem URLs can carry independent references in decoded query values,
not in their server pathnames.

The only implicit advisory native bases are the originating card's work root
and its `tmp`. Global sources have none; the `project` card is a card, not a
global source. An explicit native `.saivage/work/cards/<literal-valid-id>/…`
prefix, optionally preceded by `./`, uses the project root exactly once.
Bounded absolute paths, supported locators, aliases and parent components from
an actual base may name another specific card; a rejected project-work expression
does not fall back to card-relative inference.

For a relative structured matcher, GC uses `directory` when supplied,
otherwise `cwd`, and uses the implicit bases only if neither is supplied. A
relative structured exact address uses `cwd` when supplied, independently of
`directory`; otherwise it uses the implicit bases. When an explicit scope
yields no bounded in-card target or match scope, that input contributes nothing.

For a scoped matcher, GC composes the fixed directory prefix before the first
wildcard against the bounded lexical and resolved bases, resolves
the effective directories, and admits only specific-card scopes. The directory
or `cwd` is not a subtree mark. An independently explicit pattern can name a
card even without an implicit base. An unresolved explicit scope supplies no
fallback, and a wildcard cannot select the card. The remaining suffix matches
inventory names, not filesystem navigation. In the `globToRegExp` dialect,
`*` and `?` stay within a segment, a whole `**` segment crosses levels, and matching is case-sensitive
on normalized relative paths. Owned native matchers do not decode percent
escapes or expand substitutions; legacy inferred scoped wildcard forms are
decoded once.

The cutoff count starts only if a regular-file candidate is not already marked
by the resolver, is strictly older than `before` if supplied, and matches
directly or through a native ancestor. Neither owner status nor horizon filters
this probe or the count. It counts distinct ordinary inventoried
files and directories matching relative to the effective scopes, including recent,
already protected and administrative children, but not the scope itself, symlinks,
reserved temporary names or opaque entries. Zero matches add nothing; at 1–50,
only concrete advisory matches receive marks, and a marked directory protects
its subtree. At 51 or more, the matcher protects none of its matches. This count
does not use tool output. Complete search receipt items can independently suggest
concrete addresses as received, not a scope-wide mark. Byte slices are not paths,
and even complete displays may not preserve the original address. An independent
mark still applies if the matcher contributes nothing.

Calls, failed results and untagged displays are advisory. An unbounded suggestion
adds no mark and causes no refusal; independent bounded marks remain. GC does not
guess a prefix, suffix or fallback base from an unresolved expression or scope.
Successful receipts are advisory even with `context_policy.settlement_origin: executed`.
GC considers `write`'s `data.target` and, in `webfetch`'s `workspace_file`
branch, `data.saved_as` and `data.write.data.target` independently. The two
Webfetch addresses need not agree. Missing or non-string values contribute
nothing. GC never retries a malformed or wrong-scheme `cardwork_url` value as
a native path, prose, a partial address or a pattern. If metadata lookup fails,
a bounded lexical mark still applies; GC does not guess the alias target.
A broken current receipt can therefore leave needed work eligible for
irreversible deletion if nothing else protects it.

During marking, if a recognized operational
dependency cannot be bounded, GC stops before selection or unlink. Without
cancellation, it reports `disposition: refused`, `reason: reference_scope_unresolved`
and `result: null`, with only allowlisted failure metadata. Cancellation takes
precedence in the terminal reason: if it wins, the response instead has
`reason: cancelled` and `failure: null`. Either outcome records actual restoration.
An absent suffix below a known ancestor is not by itself unresolved. Required
resolution is independent of marking and grants no extra retention scope. This
refusal is distinct from completed global protection. Malformed required
evidence, including undecodable tool results, still stops collection before selection.

Prose inference can miss addresses, including newline-bearing filenames: decoded
CR/LF quotations are inspected for nested references, not treated as one whole
path. Discarded suggestions, over-threshold matchers and lossy displays can leave
still-needed old work on qualifying cards eligible for irreversible deletion. Neither cutoff age nor
the absence of a mark proves a file unneeded. Writer exclusion and fresh candidate
checks still apply.

Only a missing lifecycle lock selects offline CLI GC: exact interactive maintained
writer-quiescence confirmation precedes existing bound lifecycle exclusion and
generated reads. Dead/malformed/indeterminate owners refuse, and live delegation
never falls back. `--list-files` refuses a verified live owner before any HTTP
request. Offline GC loads current inputs without server/init/recovery/Git
commissioning, and preserves historical running/unmatched/native selections without
settling them. Operator exclusion, not lock absence, covers external writers.
Preview publishes/releases that lock but has no collector effects; offline results
follow successful release. Lock-release uncertainty is fatal before further output
or cleanup for every owner, including app, initializer and repair.

GC uses owner-local projections of current membership, heads, latest selected
accepted records and configured current conversation segments; it does not traverse
predecessors or old segments, reconstruct history, or validate unrelated schema,
hashes or provenance. Required containing JSON must parse, and required selection,
JSONL framing, row classification and unfinished-execution associations must be
decodable; malformed required data refuses without truncation. Irrelevant malformed
fields in valid JSON need not refuse. Ordinary consumers remain strict.

Known shell sources are excluded: `run_command` arguments' `command`,
`shell.run` action `config.script` (including its literal wrapper, in node actions
and `afterActivationCommit`), and execution scripts and launcher argv. Retained
`run_command.cwd` is conversation content, subject to the concrete-artifact and
administrative-root rules above. Compiled action cwd, artifacts, environment
literals and `inputs.args`, and configured MCP stdio command and args are
operational inputs. Explicitly shell-labelled Markdown fences are masked;
unlabelled text still receives ordinary lexical inference. Recognized non-shell
structured and executable-argument dependencies retain their applicable rules.
Otherwise eligible card work referenced only from excluded shell syntax can be deleted.

### Work GC selection and deletion

Under the settled online hold or offline exclusion, GC pairs each reached live
card's selected `artifact.card.lifecycle.status` with its horizon. This is the only
lifecycle field consumed. Missing, malformed or unknown status at use refuses
before selection (`collection_failed`, `result: null`, unless cancellation wins).
Neither ancestor status, runtime state nor a prior preview supplies card status.
The owner test applies only at final selection. Old global or excluded-card files
still trigger marking, including required checks, and global and excluded-card
sources can protect work on other cards.

For each reached live card, the horizon is the minimum current compacted-genesis
timestamp across unique configured card-session agents. An empty agent set, an
established empty session or an ordinary or restarted genesis gives no horizon and protects the
whole card work area. That card's current content can still protect concrete work
in another specific card. Missing required selections refuse; optional absent
Oversight remains legitimate.

A restart supplies no summary. GC considers retained protected content and
subsequent semantic rows, not earlier segments. References left only there
no longer protect files, including on another card. The owning card needs
real compaction of that session before it can have a horizon again.

In mtime then path order, the first applicable rule classifies each processed file:

1. Whole-work protection counts as `retained.protected`. Otherwise, if all files
   are at or after `before` and marking was skipped, count `retained.recent`.
2. Global work counts as `retained.protected`; unreached or tombstoned card work
   counts as `retained.opaque`. For reached owners, count `retained.protected`
   for any status other than `done` or `cancelled`, a resolver protection, no
   horizon or mtime at or after the horizon. Owner exclusions create no resolver
   mark or `first_global_protection`.
3. Mtime at or after a supplied `before` counts as `retained.recent`. Omitting
   `before` removes only this cutoff. Remaining files face fresh identity checks
   (including ctime); changed candidates count as `retained.stale`.
4. Apply the size floor, then the target. When observed logical bytes minus
   bytes already selected are at or below `target_bytes`, count the file as
   `retained.target`. Only files passing all checks can appear in the offline
   list, count toward removals or be unlinked.

On qualifying cards a needed file with a preserved old mtime can be deleted;
rollback cannot restore it.

For otherwise eligible card files, optional `min_file_bytes` requires an
inventoried logical size at least that large. This inclusive floor is independent
of the strict mtime cutoffs: zero permits empty files, and omission applies no
size filter. Selection applies the floor after existing protection, opacity, age
and fresh identity checks, and before the optional `target_bytes` test. It does
not narrow inventory or marking and cannot make a protected, recent or changed
file eligible.

Empty or entirely recent inventory and genuine whole-work protection can skip
remaining projection and extraction; a completed collection is not an integrity audit.
Eligible concrete in-card references can protect files regardless of age. Ignoring
administrative-root mentions can leave old card files without protection.
Separately authorized deletion may irreversibly
remove eligible historical-only card attachments while canonical
history bytes and selections remain unchanged; retained URLs need not keep resolving.
Call-local sets test candidate ancestors;
they confer no later invocation authority. There is no GC elapsed deadline or
duration knob: the call-owned CLI transport disables response header/body deadlines
but keeps finite connection establishment. Explicit cancellation is cooperative,
with actual collector settlement before release; indivisible synchronous operations
preclude a latency guarantee.

Default and explicit dry-run use the same applicable exclusion, fresh marking and
selection as delete, but perform no collector file effects and require no backup. Preview
reports hypothetical would-delete effects; delete reports only known removals.
Whenever `min_file_bytes` was supplied, a non-null result (including a known
partial result) reports `retained.below_min_file_bytes`, even if zero. It counts
only files retained by the floor, not those already retained for another reason.
Without the floor this field is omitted. All observed logical bytes, including
global, excluded-card and undersized files, enter the remaining-byte calculation.
Retained files can leave a positive `accounted_target_shortfall`.
Remaining accounted logical bytes are estimates, never whole-root/physical/free-space
claims. A separate delete always starts fresh, not from a preview report. First
failure or cancellation stops selection. Before releasing the hold or offline
lock, both completion and ordinary interruption publish one envelope of
[project notices](#project-notices) for just the confirmed deletions, if any.
Confirmation requires unlink, parent directory fsync and close, all successful.
Neither preview, file listing, refusal nor zero removals consumes the feed.
The feed, cursors and prepared notices confer no retention protection.
Deletion or publication uncertainty is fatal before **any follow-up**,
including reporting, cleanup, hold or lock release and resume.
Ordinary failures expose only bounded allowlisted original filesystem code
and syscall metadata, never messages, stacks, paths or other private error content;
unrecognized metadata is `unknown`/null, and completion/cancellation has no diagnostic.
Uncertainty remains terminal before any normal response/output. The
[online status](#online-work-gc-status) is bearer-only and in memory. GC has no
automatic schedule, saved job or durable operation report. Process loss before
publication can leave deletions without notices; there is no reconciliation.

## Analyst operations and external clients

Analyst tool composition separates the configured policy identity and effective
selected tools from actual authorship. External credential holders are attributed
as `{kind:'external-agent',principal}`; the bounded lowercase principal identifies
a credential holder, not a verified person or model. Reserved `external:<principal>`
creator/control/history labels are not AgentName or conversation identities.
Record writer globs and all required-tool conjunctions apply to the effective
selection: permitting `webfetch` without `write` cannot authorize record saving.
Preparation does not reserve state; final mutation freshly admits it.
During the [work GC hold](#work-gc-exclusion), new submissions are temporarily
refused while accepted work settles.

The shared invocation boundary validates arguments before executor entry and
preserves known failure classification and publication-fatal precedence. Real LLM
execution retains its complete wait/child reservation context. External execution
has its own invocation UUID, principal and operation-owned signal, with no fabricated
session, source input, child reservation or model wait barrier. Image production
returns normalized call-local bytes; only LLM settlement publishes conversation
PNG descriptors. External bytes must not enter the durable ToolResult union.

Initial child bootstrap acceptance records its actual creator; root bootstrap
and explicit repair remain runtime-authored. App log's `external_tool_call` row records exactly invocation UUID,
principal, project identity digest, canonical tool name (or `<unsupported>`),
settlement time, execution classification and ok/denied/error outcome. It contains
no arguments, result body, exception, credentials or client-supplied model identity.
Receipts publish only after known ordinary settlement; they are neither complete
execution history nor delivery/no-effect evidence. Publication uncertainty permits
no subsequent receipt, response, cleanup or retry. Current durable identities and
historical source changes are separately listed in the format reference.

### Direct external Analyst service

Startup selects `--analyst-mode internal|external|both` (default internal).
External/both require `--analyst-mcp-port` (1–65535),
`--analyst-mcp-principal` (bounded lowercase identifier), a nonempty unique exact
`--analyst-mcp-tools` comma list selected by the configured Analyst, and an
unpadded nonblank `SAIVAGE_ANALYST_MCP_TOKEN`. Internal mode rejects external
settings. MCP and operator REST credentials must differ. These process-owned
settings are immutable until restart, not YAML/reconfigure fields. A list with
any unsupported name rejects startup as a whole; the retired `reorder_child`
is not a configured binding. Omission or an empty list is not a valid external
selection.

The external surface is the explicit selection of configured, bindable global
Analyst operations, not a fixed six-tool catalog. Listing and invocation use the
same bound definitions, schemas and selected grant clauses. Selection does not
override each operation's authority, target or lifecycle admission. Card-scoped
workflow operations and separately authorized offline operator procedures do not
become global Analyst tools. The authenticated context resource is independent of
tool selection and does not authorize an unselected `get_status`.

The same application owns one dedicated project-digest listener at
`/mcp/analyst/<projectIdentityDigest>`, published only after canonical startup,
recovery and outbound MCP installation. Its address is the startup-only
`--analyst-mcp-host <ip>` (external/both only; default `127.0.0.1`), and its port is
`--analyst-mcp-port`. The operator `--host` never selects or implies it. The host is one
concrete IPv4 dotted-decimal address or one native, unscoped IPv6 literal without brackets;
`net.isIP` validation applies, and IPv6 is canonicalized by URL serialization. Whitespace,
empty values, DNS names including `localhost`, URLs or schemes, brackets, ports, paths,
zone identifiers, IPv4-mapped IPv6 and the wildcards `0.0.0.0` and `::` (including
expanded spellings) are rejected. Internal mode rejects an explicit host, including
`127.0.0.1`. There is no environment, YAML, token-flag or operator-host alias. The socket
binds the canonical unbracketed host and the independent port. One URL derived from that
host and port supplies the printed endpoint and the only accepted Host value: IPv6 is
bracketed, and HTTP port 80 is omitted. Startup-resolution errors occur after lifecycle-lock
acquisition and before runtime-control endpoint publication, as before. A configured address
that cannot be bound fails startup without fallback to another address or port. A successful
bind is not proof of routing or firewall reachability. SDK 1.32.3 serves stateless JSON Streamable
HTTP, revision2025-11-25, with no sessions, batch execution, GET stream or replay.
Every method requires its separate bearer, checked before Host or Origin; exact Host/path, no query, no Origin header of any value (including `null`),
both `application/json` and `text/event-stream` Accept values, and a matching
`MCP-Protocol-Version: 2025-11-25` header after initialize are mandatory.
Initialize must request that exact revision (and any supplied protocol header
must match); subsequent initialized notification, context/tool discovery and calls
retain those headers. Requests are single JSON-RPC messages, bounded to 1 MiB,
without `Mcp-Session-Id` or task extension. GET/DELETE return405 after
authentication. Initialization returns safe binding metadata/instructions; the
read-only `saivage://analyst/context` resource supplies mode, principal, digest,
card types and runtime status. No internal prompt or conversation is fabricated.

External-only omits internal Analyst model binding, not configured historical
participants, canonical indexes/evidence/startup settlement or real card-role
binding of that same agent. `GET /api/chat` retains `session_id` and adds `mode`,
`internal_enabled`, `external_enabled` without port/token/allowlist. Disabled
submissions fail409 `analyst_disabled` at the application boundary before actor,
provider or ingress. `GET /api/external-tool-calls` exposes body-free settled
receipts separately from conversation rows under ordinary operator authentication.
An authenticated SDK call to the retired `reorder_child` on an admitted listener
returns `InvalidParams`; its ordinary settled receipt has tool `<unsupported>`,
execution `rejected_before_execution` and outcome `error`, not a successful
mutation audit. A stale launch list is startup rejection, not an invocation.

For an authenticated client calling an admitted `webfetch`, a new successful
no-save text result has one retained-text total, `fetched_text_utf8_bytes`, in
both the JSON in the MCP text content block and `structuredContent.result`.
The MCP response envelope, save receipts and body-free audit receipts are unchanged.

Clients may overlap each other and internal chat in both mode; existing domain
admission, not a global turn mutex, orders effects. Disconnect loses delivery, not
admitted work or background-process ownership. One principal-owned process scope
survives calls until App containment. App shutdown closes admission synchronously,
cancels owned signals and joins work/containment. Project Stop leaves MCP available.
No receipt, retry, response or disposal follows publication uncertainty. Navigation
results remain client intents; restart_server only requests separately authenticated
operator confirmation and cannot restart via MCP alone.

## Workflow actions and execution evidence

Actions are non-LLM graph nodes; hooks are postcommit advice. Neither is an agent
conversation or an alternative acceptance authority. They share the configured
engine's routing and terminal gates, with the exact declared action-output publication below.

### Action contract and cancellation

Workflow input format 7 selects `execution.kind:agent` or `action` per node.
Actions name an exact qualified ID with two or more dot-separated components and
a contract version; each component matches `[a-z][a-z0-9-]{0,47}`. The first
component is the namespace; a plugin's relative key may contain multiple
components. No aliases, case normalization or suffix dispatch exist. Only explicitly
compiled operations exist. The builtin `shell.run` contract1 launches captured
`bash --noprofile --norc -o pipefail -c <script> saivage-action <args...>`.
Script and isolated argv remain separate; no implicit `set -e` is added.
Project-relative cwd and at most 16 exact generated artifact paths are configured,
not inferred or scanned. Node actions and `afterActivationCommit` use the same
compile-time `env` rules: the map defaults to `{}`, names match
`^[A-Za-z_][A-Za-z0-9_]*$` except for the exact, case-sensitive `PROJECT_ROOT`
and `SAIVAGE_ROOT`, and each literal value is at most 4096 UTF-8 bytes. YAML
environment interpolation does not apply to action config or inputs; Bash still
expands the script at runtime. Name admission does not certify values as
nonsecret; workflow literals are not a supported secret-delivery channel.
Timeout defaults to 120000ms (maximum600000); TERM grace defaults to2000ms
(maximum10000).

Its four required outcomes are `passed`/`failed` with observed integer
`exit_code`, `signalled` with actual leader `signal`, and `timed_out` with an
explicit `reason` after termination/join. Spawn or evidence failure is an engine
error, not nonzero. Cancellation returns the exact control interruption after
cleanup, never a configured result. Active-card cancellation retains ownership
through finite action cleanup and matching delivery settlement before successful
CANCELLED publication and root/child release. A distinct cleanup failure is a
containment failure, not successful cancellation. Captures have a 5000 ms post-group settlement
deadline; unavailable evidence remains failure. External effects stay unknown.
Pause still parks only autonomous provider admission: admitted action chains may
continue until a provider frontier or natural completion. Stop contains them.

Flat required typed values support ordered cases (first match, mandatory
otherwise) and selected successor inputs. Private fields cannot route or feed
successors. An invalid return after effects fails without retry. Agent results
follow the separate [`emit_result` summary limit](#exact-terminal-result-limit). Actions cannot
initialize, clean or close authored records. Except for the exact action output
binding below, actions cannot write records; `continue/exists` requires
fresh accepted authored content. Shared terminal/export/notification gates still
apply. Workflow results identify the actual agent or action executor; actions
create no agent session. Their lazy execution log distinguishes entry, observed
spawn and retained completion; absent completion means effects unknown, not live
status or permission to replay.

### Optional action output record

Three explicitly configured quality actions cover JavaScript ESLint, type-aware
TypeScript ESLint and Python Ruff. They share the ordinary finite action/output
owner, use preprovisioned exact native pins, and are absent from default workflows.
Findings are analysis evidence, not workflow/product acceptance; incomplete coverage
or native/configuration failure is never clean. See [quality configuration](../reference/configuration.md#quality-actions).

For Ruff, failed file discovery establishes no coverage. Only a successful,
validated `--show-files` result can identify omitted files as `ignored`.
If Ruff validly checks some intended files but omits others, the checked files
count as `analyzed` and their findings remain available. The action still returns
`analysis_failed` with `coverage_complete: false`.

A node whose compiled action declares output may set `output_record: check-report.md`, naming one declared
nonbootstrap own-card record required by that node as `continue/updated`. Agent
nodes, no-output actions and hooks cannot select it. Compiled declarations select
`command-stdout` (including shell.run) or `returned-text`; no caller chooses a
capture path or substitutes output for routing values. No wildcard, foreign record,
initializer, clean mode or stderr source is supported. This binding
alone grants exact action write authority; agent tools, writer globs and later
assessment permissions are unchanged. See the [configuration example](../guides/configuration.md#add-an-action-before-acceptance).

Node entry rejects any open destination draft before launch and captures the
ordinary head identity/revision baseline. Command-stdout requires a fulfilled
command join, known group absence, stdout EOF without capture error and settled
cleanup. The node consumes
the exact runner-selected stdout file once, closes it, then calls the normal
record acceptance owner. Returned-text instead uses separately validated copied
UTF-8 bytes from the operation's private result after cleanup, with actual nullable
process facts. Publication freshly rejects intervening drafts. Absent,
empty, baseline0 and closed accepted destinations are allowed without rendering
an initializer. Only substantive UTF-8 text up to 1 MiB of raw bytes is accepted;
invalid UTF-8, NUL, whitespace-only, missing/nonregular/unreadable or oversized
output fails without truncation, placeholder or old-record fallback. BOM, CRLF,
Unicode, whitespace, trailing newline and valid terminal escape bytes are retained
literally; normal safe outbound text/markdown projection still applies.

Inspecting the physical capture through execution preview/download uses the shared
[Files bounded UTF-8 rules](operator-ui-contracts.md#files-processes-and-evidence),
including control-density refusal and protected-source admission. That inspection is
independent of stdout record acceptance and retention: an accepted report does not
guarantee an available or previewable capture, and a missing capture is not
reconstructed from the record.

Passed, nonzero failed, signalled and timed_out outcomes publish eligible whole
captures and retain their original branch and actual leader/deadline facts. A
finished capture does not imply completed program work or semantic approval.
Cancellation before publication publishes no report; cancellation after the
synchronous publication/acceptance section does not undo factual effects. Spawn,
capture or cleanup failure publishes nothing. Publication uncertainty is fatal
before follow-up reads, writes, logging, acknowledgement or cleanup.

The existing publisher writes an immutable accepted6 artifact and fresh selecting
head, independent of capture retention. Each new invocation may publish equal
text as a new positive document version; agent no-op rejection is unchanged.
Normal updated-head, export, descendant and promotion gates still run. A later
gate failure leaves the factual report available but does not grant DONE. Action
acceptance returns ordinary immutable record links, never closes a fake draft.

Accepted `author` is card-agent (`agent`, actual author `card_id`), historical agent
(`agent`), external-agent (`principal`), runtime
(`purpose:bootstrap|repair`) or action-output. Action provenance contains the exact
operation/contract/provider, activation, invocation, node and ordinal, actual
nullable process/leader facts, output source/byte size/SHA256 and outcome. Strict
accepted reads compare the descriptor to the literal body and enforce generic
fact consistency plus shell-specific contract1/exit/outcome rules without today's operation
map. Generic retained contract versions are positive safe integers. Returned text
is not native stdout, agent authorship or a verdict.
Current/history API and ordinary record read data expose this author; draft and
baseline `content_author` are null, even over shell-authored accepted backing.
Typed record observations remain selection/hash/exposure facts without authors;
shell publication creates no synthetic conversation/tool observation. Retained
opaque old observations are not normalized. See the [generalized output
cutover](../architecture/durable-format-changes.md#generalized-action-output-cutover)
for source applicability, unchanged conversation12 and separate adoption consent.

### Typed operation inputs and routing

The compiler requires exact qualified IDs, versions, providers and supported
bindings from explicit trusted module declarations; it never discovers plugins.
`shell`, `git` and `saivage` namespaces are reserved; only `shell.run` is builtin.
Unknown operations, duplicate namespaces/IDs, shadows and unsupported bindings
fail. Required flat fields are string, boolean, safe integer or string list;
declarations may constrain string enums/integer ranges. Limits: 32 fields,
4096 UTF-8 bytes/string, 256 strings/list, 64 KiB encoded values. Unknown,
missing, invalid or oversized fields and undeclared outcomes are engine failures
even after real effects; no retry or false no-change outcome is synthesized.
Private fields cannot drive cases, successor inputs or retained public fields.
Cases have stable IDs, one typed `eq|gt|gte|lt|lte` test, at most eight per outcome
and mandatory `otherwise`; first matching case wins after strict validation.
All routes participate in ordinary graph/export/notification admission.
Node/hook input suppliers are explicit literals or card facts; only hooks admit
committed status. Selected predecessor outputs bind destination fields, checked
on every incoming route and again before effects. There is no prior-log replay,
implicit merge/default, arbitrary JSON/expression or dynamic target.

### Postcommit hooks and entry context

One optional `workflow.after_activation_commit` action may filter natural
`done|blocked|failed` settlements. Supervisor invokes it only after known outcome
commit/currentness check and before processor join/owner release. It receives
the committed immutable selection, not card mutation authority. Ordinary failure
is advisory and cannot undo the outcome; containment/storage failure still fails
settlement and publication uncertainty is fatal before follow-up. It does not
run for recovery, Stop, cancellation, reopen, creation, queue or record writes.
No retries, recursive triggers, durable queue or replay occur. Required pre-DONE
checks belong in normal action nodes. Halt joins the whole finite raw action/hook
cleanup and matching delivery consumer; process exit alone is insufficient.
Actions/hooks never receive notifications or fabricate agent/tool/provider rows.
Required sessions derive only from actual agent nodes. Existing agent correction,
fresh record/parent context, exact reviewer selection, descendant and terminal
gates remain unchanged. Agent-selected typed transition context is quoted factual
data, not a new instruction or capability.
Nonempty selected inputs arrive once per actual entry, including lifecycle entry,
STOPPED recovery, urgent re-entry and configured outcome/pending-notification edges,
as one ordinary compactable quoted user message. Empty inputs add no message.
Outbound projection preserves the selected typed values and their field names.
Execution observations retain only fields selected by the compiled operation
and its retention declaration; selection is not a credential-name rule.
Covered text survives only as ordinary summary material, not guaranteed
verbatim memory; a fresh entry resolves and delivers fresh inputs again.

### Retained execution evidence

`records/executions.jsonl` is a lazy card-owned strict version3 `card-execution`
family, not an authored record or workflow state. Each append is one nonempty
newline-terminated envelope. Whole-log consumers validate identity/associations
and all retained rows, not just a requested page. Entry precedes launch and does
not assert effects; process start requires actual observed spawn. Missing finish
is valid incomplete evidence. Only a torn final suffix after a valid complete
prefix may be truncated; complete corruption fails at actual read/append, not
a new startup scan. No reader closes or resumes an invocation. Selected captures
are actual runner files; up to 16 exact generated artifact paths are observed
after known settlement and remain mutable current-source references, never
snapshots. Absent artifacts have no invented link and later missing files are
unavailable. Authenticated execution list/detail/exact-reference files share
Files source and alias restrictions, including attic refusal, apply to execution
files. The strict preview returns only `source` (`capture` or `current`) and
`content`; download is a bounded UTF-8 attachment of that same selected Files text,
not a separate raw read.
Public named inputs and retained values use their original names for secret-name
neutralization while preserving declared types and list cardinality. Raw operation
values and retained evidence remain unchanged. Private configuration and environment
are omitted from execution detail, not published as placeholders.

An ordinary capture failure alone gives an action or hook an `unavailable`
finish, not a returned `failed` outcome. Even if only stderr capture failed,
`outcome` and `output` are null, `values` is empty, no report is accepted and
external effects remain unknown. The executor rethrows the original error.

The finish retains observed leader exit or error and timestamps, group state
and diagnostic, and each stream's state and first error even after the process
leaves the runner's list. An exit is not guaranteed: group absence does not
establish one, nor does a termination request establish a signal. Each process
diagnostic in the finish is preserved up to 4096 UTF-8 bytes. Longer diagnostics
are shortened at a Unicode scalar boundary to fit ` [truncated]` within that limit.

### Native execution and source settlement

Native Git evidence uses logical start/finish and sequential command start/finish rows, not action/provider
impersonation. It records the actual step, invocation/card/parent/activation,
optional node/ordinal, reported known effects and refs/OIDs, source-return result
and exact captures/private-index artifact selection. Missing finish means effects
unknown; reported source return is not product approval or a resumable phase.
ON requires explicit provisioning and successful source commissioning. Each command
must naturally settle its entire managed group and captures before another command
or source observation. Deadline/Stop termination rejects even an exited-zero leader;
known containment is not a successful source return. Optional binary input belongs
to the existing runner, not a helper protocol or durable source-body field.

The dependent Supervisor source owner orders root/child entry before provider work
and failure/cancellation source return before terminal outcome and lease release.
Runtime Stop takes over native command ownership rather than promising Git cleanup.
Urgent held-source failures preserve queued notifications and suppress continuation;
containment does not certify a restored checkout. Fresh commissioning and eligible
bundle/configuration admission are prerequisites to running ON.

Product acceptance prepares post-edit source before claim, record closure and the
successful result settlement. Writers are joined without disabling corrective
feedback; records, current node ownership, descendants, review freshness and pending
notifications are consumed again after the await. Review entry prepares its exact
candidate before the Reviewer sees it. Approval and later root reviewed completion
verify that same clean tuple, never checkpointing later dirt under an old review.
Root assessment retains the promoted review author/summary separately from its own
closing record exports. Correction results never supply product approval.

Supervisor delivery verifies the accepted child/root tuple and actual parent,
squashes onto the parent's real checkout/index, and publishes the completed parent
and child source facts before DONE or lease release. No-change delivery creates no
empty commit. Dirt introduced after accepted emission refuses delivery and holds
source; containment is not permission to attach a fresh checkpoint to old approval.

Under ON, global source writes require a genuinely stopped runtime and the exact
clean commissioned delivery selection. Starting, running, paused, transferring,
halting and stopped-but-held private source are denied. The final resolved
destination is classified synchronously before mkdir, edit-content reads or writes;
new paths resolve their existing ancestor, and aliases grant no additional access.
Multi-file patches admit every destination before any effect. Webfetch repeats
final admission after the network await. Records and permitted unrelated files keep
their own authority; OFF retains mid-run Analyst file behavior. An operator source
edit is not card work: later Run refuses unattributed dirt rather than adopting it.
Run reserves its existing starting ownership before asynchronous entry, without
waiting for the submitting Analyst turn to finish.

Global ON bindings reject unknown command-backed tools/quality and MCP writers,
using actual canonical provider bindings. Read-only tools and existing process
observation/containment remain available. The MCP owner freezes this restriction
from startup workflows and refuses later register/replace/start/restart/catalog
refresh/invocation and enabled persisted reconciliation before effects. Later
configuration cannot hot-enlarge the frozen global tool surface or MCP eligibility.

The configured correction Executor handles pending native tasks directly on reentry.
Its `source_ready` requests native verification after its command writers settle;
invalid source receives ordinary corrective feedback, not product acceptance.
Verified correction resumes the saved ordinary entry, including STOPPED after a
surviving urgent interruption. A blocked completed rewrite publishes the verified
current tip but retains the original task/history and latest partial snapshot.
Only an entry refusal with a proven untouched clean parent produces runtime
`git-workflow-blocked`; partial or unknown transfer remains a containment failure.

### Parent direction and public notifications

Parent `activate_card` requires strict `{card_id,instructions}` with non-whitespace
direction preserved byte-for-byte. Trusted parent card/session/input/call provenance
comes from its exact existing lease. Direction remains advisory across that actual
child activation's nodes and agents, including summaries. Exact joins retain it;
different leases cannot overwrite it. Reactivation supplies new direction; root has
none and grandchildren do not inherit it. Stop reconstructs no old lease or text.
Same-owner urgent re-entry retains direction; root replacement has no parent.
Ordinary matched parent results and record/Reviewer acceptance gates remain.

Only exact configured global Analyst/Oversight may select public `queue_notification`,
including renamed roles. All card agents and nonselected globals reject at compilation,
even when unused. Internal notifications, card recipients, pending alternatives,
normal/urgent admission and append-before-remove delivery remain. Historical Planner
tool JSON is retained history, not a current supported public call.

The selected conversation and its compacted or restarted context are inspectable through
the existing operator contracts. The public projection preserves ordinary summary
prose and selected current/exact-history text and tool data; protected instructions retain their
public coordinates and protection. Selection, cursors and strict consumption scopes are
unchanged. The reader has one scroll surface and combines exact tool exchanges at the
request position, with a later-result cue and both original anchors/coordinates/times;
canonical source order is unchanged. This conversation is a basis for request assembly,
not the exact model request: prepared/static additions, tool definitions, protocol encoding
and private replay differ. A separate optional current-instructions read composes loaded
static configuration, not historical or exact-request snapshots. Activation boundaries
separately record historical prepared instruction evidence as described below.
See [conversation presentation](operator-ui-contracts.md#conversation-readers).

## Caller-aware operation admission

Creation is not dispatch, deletion is not cancellation, and reopening is not
activation. Similar lifecycle sets do not confer another caller's authority.
The following matrix is the operation-specific admission contract, not an
aggregate permission implied by a role name.

In the admission table and lifecycle rules, **Planner** on a child control
means the authorized active parent session. In `lean` that is `manager` at
`manage`, not `planner`. The global Analyst contract is separate.

| Operation and caller | Scope/readiness and lifecycle admission | Additional admission | Durable effect |
| --- | --- | --- | --- |
| Planner create | Current Planner card through its active session; parent may be backlog, changed, running, blocked, or stopped | Type from the node's creation enum; live parent, workflow and depth checks still apply | Backlog child publication followed by the parent link |
| Analyst create | Explicit global target while intervention-ready; parent must be non-running and otherwise creation-admitted | Selected Analyst ceiling/tool, permitted child type; depth above twelve rejects before parent workflow admission, and depth twelve requires a leaf workflow after ordinary admission | Backlog child publication followed by the parent link |
| Planner edit | Immediate child only; backlog/changed/stopped preserve status, blocked/failed may change, running/done/cancelled reject | Required `card_id` and `title`; no status argument | An admitted equal title publishes nothing. A different title publishes one metadata update, preceded on blocked/failed by a separate `status -> changed` publication |
| Planner reopen | DONE or FAILED immediate child through the exact active parent owner | Parent activation remains active/open and application-admitted; target has no activation owner; no caller-supplied parent, activation, reason, content, or ancestor scope | Exactly one child status version to CHANGED; current result/error/completion clear through the existing status effect, historical versions and accepted records remain; no parent/ancestor version, propagation, notification, dispatch, audit, or automatic activation |
| Analyst reopen | Explicit global target while intervention-ready; blocked/done/failed only | No content delta; eligible resting ancestors are included by changed propagation | Status-only changed propagation and notifications; this is not activation |
| Planner cancel | Immediate child through the exact active parent owner | Owner-first delegation; Planner performs no target/status/subtree preflight | Supervisor claims the active suffix and publishes cancellation deepest-first |
| Analyst cancel | Explicit non-root target; no intervention-readiness requirement | Complete requested subtree preflight rejects the whole request if any member is done or cancelled | The same Supervisor cancellation authority after successful preflight |
| Analyst notification | Explicit target without intervention readiness; ordinary operation-entry admission and cancellation still apply | Exact target must accept notifications and any current activation owner must have an open terminal winner | One audited notification enqueue, even while running, paused, or stopped; normal awaits an ordinary recipient opportunity, urgent may interrupt exact live work without promising delivery |
| Planner activate | Immediate child through the exact active parent owner and invocation lease | Compiled activation type; target entry status; exact Supervisor owner/currentness admission | Running publication and child execution ownership |
| Analyst delete | Explicit global non-root targets while intervention-ready | Each requested target must exist and be authorized. After strict consumption of the complete active linked tree, any running member of the requested subtree union vetoes deletion | Permanent tombstones in deterministic child-before-parent order; this is not cancellation |
| Record mutation | Current canonically linked target and actual bound caller | Every required selected tool must match the same record relationship/name clause; live card activation, inactive nonself target, or Analyst admission as appropriate | Self draft; nonself card acceptance with BLOCKED→CHANGED only; existing broader Analyst propagation retained |
| Analyst non-record write/edit | No intervention-readiness requirement; OFF permits mid-run. ON source destinations additionally require final synchronous stopped/clean delivery admission. Ordinary cancellation, permissions, and path admission apply | Existing project/scoped-file routing, not record authority | One file mutation and one `workspace.write`/`workspace.edit` audit append attempt; no ancestor propagation |

Analyst create and cancel return `success:true` for the known applied principal mutation and include `propagation:{ok:true}` or, on an ordinary best-effort propagation failure, `propagation:{ok:false,partial:true,error}` in result data. Create preserves its direct card-view shape; cancel preserves its existing fields. `partial:true` means the overall request is only partially fulfilled and propagation may have applied a prefix; it certifies neither which ancestors changed nor that any did. Record mutation retains its existing propagation reporting; plain file edits have none, and reopen has distinct lifecycle/notification semantics. Audit `ok` describes the principal effect, not advisory delivery; detail remains in the settled tool result. Publication uncertainty propagates fatally without result construction, audit, follow-up reads/effects, retry, or rollback.

Operator tool presentation distinguishes recorded settlement from domain outcome:
successful process observation can report running or nonzero exit, an open record
draft is not acceptance, and queue success is not notification delivery. The
physical transcript retains source order and provenance. Readers visually group
a matched result at its call, keeping separate request and result anchors,
original positions and times, and a later-result cue when entries intervened.
Semantic inspection exposes existing safe evidence and coverage, never inferred
completion, replay permission or fresh enrichment. See the
[conversation UI contract](operator-ui-contracts.md#conversation-readers).

Selected tools plus a matching record clause are necessary but not complete admission.
The current URL must resolve to a canonically linked card; scope and name must match
within each required tool's same clause. Self writes draft; authorized inactive
nonself and Analyst writes directly accept without adopting another owner's draft.
Runtime/lifecycle admission, native ownership and GC exclusion remain independent.
Record edits require existing content and at least one literal match. Multiple
matches require `replace_all: true`. Record mutations reject empty, whitespace-only
or unchanged results.

Deletion is not cancellation, reopening is not activation, and creation authority is not dispatch authority.

## Card identity and lifecycle

Card heads/mailbox use format 1 and ordinary/tombstone documents format 8. Only
heads supply current `version_seq`, `updated_at` and pending notifications;
ordinary history supplies its own immutable revision/time and no historical queue.
Durable payloads exclude `subtype`, `assigned_to`, `metrics`, `estimate`,
`started_at`, `duration_ms`, `status_text_author_session_id`, `latest_self_report`
and `metadata`, even null. Card `priority` and `urgency` are also absent, not
scheduling controls. There is no `depends_on` field or declared card-prerequisite
gate. There are no tags, generic related-card list, top-level
status, stored parent/depth or durable allowedActions. Retained status text/time,
lifecycle provenance, immutable type and membership/order remain strict.
Hierarchy/detail are separate public projections. These current contracts do not
authorize adoption or infer compatibility with former stream layouts.

Card IDs use the source-derived grammar and depth ceiling in the exact block below.
Root depth is zero; non-root depth is the hierarchical segment count.
CardService domain methods reject malformed card IDs; a well-formed inactive target instead produces that method's specified null, empty, or not-found result.
Each parent has a deterministic local spreadsheet sequence.
Every child-creation call starts at the first segment, derives the exact candidate namespace, and advances only when exclusive candidate `mkdir` returns `EEXIST`; it never enumerates siblings or inspects a collided path.
Successful directory creation is the sole claim authority and permanently consumes that segment, including when later publication or linking fails.
Parent and depth are derived from identity and absent from durable card snapshots.
Derivation never grants membership: exact path and history reads require each next ID in the reached parent's monotonic `child_membership`.
API routes, records, sessions, events, process provenance, and UI links preserve the same value; the mutable one-based sibling-rank label is `logical_path`, is derived from active indices in filtered `active_child_order`, and is null for root.

### Exact card identity contract

<!-- saivage:value-contract:card-identity:start -->
```text
identity.card = {"alternatives":[{"kind":"literal","value":"project"},{"kind":"pattern","source":"^card-[a-z]+(?:-[a-z]+){0,11}$"}],"maximumSegments":12,"minimumSegments":1,"pattern":{"anchored":true,"flags":"u","source":"^card-[a-z]+(?:-[a-z]+){0,11}$"},"segment":{"anchored":true,"flags":"u","source":"^[a-z]+$"},"separator":"-","stem":"card"}
constant.maximum-card-depth-segments = {"unit":"segments","value":12}
```
<!-- saivage:value-contract:card-identity:end -->

One non-root creation attempt accepts exactly `NewChildCardInput`.
After basic input validation it exact-reads and validates the parent, computes resulting child depth, and applies the [exact card identity contract](#exact-card-identity-contract) maximum before ordinary parent workflow/lifecycle admission, child-workflow lookup, fresh-parent reads, namespace claim, or any write.
The over-limit error reports the attempted depth and that source-derived maximum.
In-limit creation next performs ordinary parent admission, resolves the selected child workflow (retaining `No workflow for child type '<type>'.` precedence), and at the [maximum card depth](#exact-card-identity-contract) requires that workflow's compiled `permitted_child_types` be empty; otherwise it rejects with the selected type and source-derived maximum.
Only after this complete initial sequence does it directly claim the first candidate whose exclusive namespace `mkdir` succeeds, progressing within that call only across `EEXIST`.
Every other claim error propagates immediately.
`publishInitialChildCard()` sets `created_by` from the child creation input and publishes `bootstrap_content` as the first accepted version of the child workflow's configured bootstrap record, with the creator as `bootstrap_author`.
For the root, `publishInitialProjectCard()` takes `InitialProjectCardInput` (`{title, bootstrap_content}`), sets `created_by` to `runtime:bootstrap`, and attributes the configured bootstrap record's first acceptance to `{kind: 'runtime', purpose: 'bootstrap'}`.
The namespace claim returns the exact candidate ID constructed one segment below the requested parent.
After publishing the child's configured sessions, bootstrap records, initial artifact and selecting head, `CardService.create()` rereads the linked parent, requires that it still exists and does not already list the child, and rechecks lifecycle, workflow and child type permissions.
`publishCardVersion()` validates the transition against the current parent and publishes one parent version that appends the child ID to both `child_membership` and `active_child_order` and includes `child_link` metadata with `runtime` as both actor and surface.
Only after the parent head selects that version does `CardService.create()` emit the change effects.
A claimed but unlinked namespace remains consumed and invisible, and reported write failure authorizes no follow-up read, retry, or reconciliation.

Cards form a strict tree.
Card type is chosen exactly once and selects that type's independently compiled workflow; there is no planning/terminal family.
Child capability comes only from the intersection compiled for the active node between its named agent's global ceiling and the parent type's `permitted_child_types`.
Any card type may permit children.
Card statuses use the exact lifecycle vocabulary below.

### Exact card lifecycle vocabulary

<!-- saivage:value-contract:card-lifecycle-vocabulary:start -->
```text
vocabulary.lifecycle-status = {"members":["backlog","blocked","cancelled","changed","done","failed","running","stopped"]}
```
<!-- saivage:value-contract:card-lifecycle-vocabulary:end -->

`backlog` is the initial creation state: every planner or Analyst created card publishes backlog with null result, error, and completion.
It is inactive, nonterminal, mutable, notification-capable, and incomplete for descendant-completion checks.
The configured `BACKLOG` entry activates it; generic status moves it to running, and cancellation and deletion retain their separate operation rules.
A real immediate-child Planner `edit_card` delta and an accepted Analyst record mutation modify it without changing its status.

`changed` is an inactive, nonterminal, mutable, notification-capable state representing modification or explicit reopening for reconsideration. It does not imply a content edit and is incomplete for descendant-completion checks.
It has the configured `CHANGED` entry.
Generic status reopens blocked, done, or failed to changed, while running-to-changed is not an operation.
A real immediate-child Planner `edit_card` delta and an accepted Analyst record mutation modify it without changing its status; successive Analyst corrections require no intervening activation.
It moves to running through activation and to cancelled through cancellation.

`running` is a durable lifecycle value, not proof of a current live activation.
Normal execution has an exact activation owner, but successful same-process Stop
can clear live owners/current work while leaving durable cards running. Fresh
startup or later explicit Run performs the specified [recovery](#startup-and-run-recovery);
neither retained card status nor a socket connection establishes liveness.
It is nonterminal and preserves notifications.
Terminal completion is owned only by a non-cancelled activation outcome on a running card, producing done, failed, or blocked; cancellation moves it to cancelled. The Supervisor alone may publish running-to-stopped after full-chain recovery stabilization at startup or explicit Run, or after safely joining exact urgently interrupted live activations, including project before its in-run STOPPED replacement.
Running-to-changed is not an operation. Only the exact live parent with the same `activate_card` invocation lease can join an active or settling child activation. Neither a sibling nor a new invocation can join it or replace its direction.

`blocked` is an inactive, unresolved activation result.
It settles the current activation and returns control to the parent, but it cannot support successful ancestor completion, remains notification-capable, and is absent from the running chain.
When a prerequisite becomes available or stale direction needs correction under a sound brief, the authorized active parent Planner can call `activate_card` directly on its blocked immediate child with current instructions. This selects the configured `BLOCKED` entry without an edit or reopening. Planner `reopen_card` rejects blocked children.
A blocked planning card may create a backlog child subject to the ordinary caller, type, runtime, publication, and linking gates.
A real immediate-child Planner title change or successful propagation of an accepted child brief amendment moves blocked to `changed`; an equal title does not. Unlike Planner reopening, authorized intervention-ready global Analyst `reopen_card` also accepts blocked and uses changed propagation, as do accepted Analyst record mutations.
Cancellation and deletion retain their separate rules.

`stopped` is inactive, non-running, nonterminal, mutable, notification-capable, and incomplete for descendant-completion checks.
It is never an active child or running-chain member and is never dispatched automatically.
After a dirty shutdown, successful Supervisor recovery moves the linked running chain to `stopped`; it does not infer a lifecycle from uncertain work effects.
Existing intervention-ready Analyst authorized record/card mutations and a real immediate-child Planner `edit_card` delta may edit it without changing its status.
Explicit project Run, an urgent in-run root replacement, or exact parent `activate_card` reuses it through the configured `STOPPED` entry; new child creation remains `BACKLOG`.

`done` is a terminal success state carrying a `DoneResult` with null error and a completion timestamp.
It is notification-empty and not cancellable.
It admits no further activation; an accepted Analyst record mutation, the global Analyst `reopen_card`, or its exact active parent Planner's owner-bound `reopen_card` reopens it to changed, while Planner `edit_card` rejects it, and deletion retains its separate operation rules.

`failed` is a terminal failure state carrying a `FailedResult` with error equal to its summary and a completion timestamp.
It refuses notifications and direct activation. Like `blocked`, it prevents successful ancestor completion. With no change to the assignment, the [parent route](#activation-admission-outcomes-and-cancellation) is explicit reopening followed, if warranted, by separate activation.
An accepted Analyst record mutation, the global Analyst `reopen_card`, its exact active parent Planner's owner-bound `reopen_card`, or a real immediate-child Planner metadata delta reopens it to changed; an equal Planner patch does not.
It remains cancellable and subject to deletion's separate operation rules.

`cancelled` is a terminal cancellation state reached only through the cancellation authority.
It is notification-empty, not itself cancellable, and carries null result, error, and completion.
It rejects Analyst record mutation and Planner metadata edits and admits no activation or reopening; deletion retains its separate operation rules.

## Card read models and freshness

In the Cards operator view, the opaque ID in `/cards/:id` is the sole selected-card authority.
CardStore owns disjoint immediate-child slices, route-selected displayed-only detail, separately loaded compiled record descriptors, exact effective current record content, selected version metadata, selected artifact, and current-relative diff.
Each exact resource remains an independent REST and request-owner authority.
The work-first Overview reuses those same selected-card descriptor and current-record
authorities: after admitted selected detail, it reads the configured bootstrap and every
declared current record independently, without an overview endpoint, aggregate cache, or
summary read model. Presentation may excerpt and disclose the returned content, but it
does not infer progress, completion, acceptance, or a wait reason from arbitrary record
names/content, revision counters, timestamps, workflow position, session activity, or
child lifecycle. Draft/Accepted presentation comes only from the current record's
`effective_content_source`; lifecycle `done` remains acceptance rather than independent
verification. Wire, lifecycle, freshness, and persistence contracts are unchanged.

The current Card REST contract is granular.
`GET /api/cards/:id/children` proves active root-to-parent linkage and returns exactly one `{id,title,type,status,permitted_child_types}` parent plus ordered active immediate-child summaries of that same shape.
Required `permitted_child_types` is the card type's ordered startup-compiled child-admission policy; it is not evidence that a current child or descendant exists.
The operation consumes each linked child's exact current head/selected snapshot only to classify that child; it never projects or follows the child's raw links, opens a grandchild namespace, or returns `children`, `has_children`, descendant counts, or another grandchild fact.
A retained tombstoned link is omitted and terminates traversal.
`GET /api/cards/:id` returns the strict `{card: ...}` envelope defined by
[`CardDetailResponseSchema` and `CardDetailSchema`](https://github.com/salva/saivage-v3/blob/HEAD/src/contracts/operator-api-runtime-cards.ts).
Its current detail includes the exact UUID `head_id` and mutable `version_seq`:
equal revisions alone do not identify the same selected head. It reads the selected
card head/document, but no record definition, record head or record document.
The owning schemas, not a second exhaustive prose field list, define the response.
It contains no assignment, start, note, notification, child, or operator-summary data.

`GET /api/cards/:id/records` proves active linkage and returns the selected card type's startup-compiled declarations in declaration order, with exact `{name,format,schema,bootstrap,current}` descriptors and no write-authority field.
It does not discover dynamic names.
`GET /api/cards/:id/records/:name` validates both path grammars before file access, proves active linkage, resolves declared metadata, and reads the exact record head and selected acceptance, returning current effective content.
A missing optional record head is exactly `card_record_not_found`; a missing bootstrap record head, a malformed record head or selected document, and every unreadable reached current authority are server failures.
Publication uncertainty is rethrown before every ordinary absence mapping and reaches the existing fatal boundary.
Ordinary titles, lifecycle summaries/errors, descriptor schemas, and record content retain their text within their exact projected response shapes.
Current authored-record content, explicit record versions, and record diffs share the authored-record outbound artifact projection.
Record-diff view selection, equality, line counts, and hunk construction use the selected ordinary record text.

### Which Cards reads a write can refresh

A hint names a REST resource to read again, not the fields that changed.
Cards freshness frames are strict exact targets; the broad `{t:'invalidate',resource:'cards'}` frame is invalid.
The complete wire union is:

```text
{t:'invalidate',resource:'cards',scope:'children',card_id:<parent-id>}
{t:'invalidate',resource:'cards',scope:'detail',card_id:<card-id>}
{t:'invalidate',resource:'cards',scope:'history',card_id:<card-id>}
{t:'invalidate',resource:'cards',scope:'diff',card_id:<card-id>}
{t:'invalidate',resource:'cards',scope:'record',card_id:<card-id>,record_name:<configured-record-name>}
```

`children.card_id` names the parent key of `GET /api/cards/:id/children`;
`detail` names the card itself, `history` its ascending card-version metadata,
`diff` a displayed diff against current and `record` one effective current
configured record.
The mutation owner publishes targets only after successful canonical publication, according to this effect matrix:

| Successful mutation effect | Exact Cards targets |
| --- | --- |
| Any actual current card-version change to `C` | `detail(C)`, `history(C)`, `diff(C)`, `children(C)`, and `children(P)` when `C` has active parent `P` |
| Child link owned by parent `C` | the preceding version targets for `C`, including `children(C)` for membership/order and `children(P)` when `P` exists because `C`'s containing row changed |
| Tombstone of `C` | preceding card targets plus one `record(C,name)` for every compiled definition on `C` |
| Node entry successfully initializes an absent record head with current-only baseline 0 | only `record(C,name)` |
| New closed accepted configured record for `C` | only `record(C,name)` |

No-op and reported write failure emit nothing.
Creation's pre-link bootstrap record emits no record target; the successful parent link emits its parent-version targets.
By contrast, publishing baseline 0 can refresh a selected record that CardStore
previously accepted as empty, before any draft or accepted version exists.
Initialization with an existing head is a no-op and sends no hint.

Opening, editing or discarding a draft changes the mutable record head and advances
its revision without adding accepted history or emitting a Cards target. Opening
an already open draft is a no-op. Closing a draft or directly accepting a nonself
or Analyst mutation adds an accepted version and emits only the exact record
target, never card-version history.
Subtree deletion emits each successfully committed tombstone's targets from its preflight-known parent before attempting the next append.
Targets do not cascade above the containing parent.

For example, editing an open `status.md` advances its record revision but
sends no hint. Successful close targets only `record(C,status.md)`. If `C`
is selected and CardStore has already accepted content or an empty result
for that record, receiving the hint refreshes that one current read. It
doesn't load an unread record or refresh card history, detail or siblings.

Likewise, a `children` hint refreshes only a loaded parent slice. Other
targets require the selected card: accepted detail, visible accepted history
or a visible current-relative diff with its retained request key.

### Reconnect and request ownership

The initial socket open for each authentication/configuration identity is baseline-only; every `reconfigure()` resets this one-open suppression before replacing the connection.
Bootstrap/token change reconfigures, resets CardStore, and starts exactly one ordinary root load whether that request is still pending or already accepted when the baseline socket opens.
Later opens are reconnect-eligible. CardStore checks loaded hierarchy slices,
selected detail, visible accepted history and the visible keyed diff once
at reconnect, skipping `refresh-failed` scopes in that check. It neither
discovers ancestors nor preloads branches.

Records follow the selected detail, not a snapshot of record hints.
An eligible reconnect detail refresh also starts a descriptor reload. If the selection
still holds and descriptors load successfully, CardStore loads each declared
current record, joining an existing read for the same name. This can include
a record whose own previous refresh failed.

Each exact scope has one current request-owner object containing its `AbortController` and promise.
A newer same-scope request immediately aborts and replaces it; success, rejection, and finalization may mutate state only while that exact owner remains current.
Selected record reads pass their per-record abort signal through the exact Card content request and additionally require the same selected `{cardId,recordName}` owner, so a completion after route change cannot affect the new card.
Reset aborts and removes every owner before clearing accepted state.
Refresh starts by marking only that accepted scope stale; success atomically replaces it and clears stale state.
Non-404 failure retains exact accepted data, marks only that scope `refresh-failed` and displays the error. Exact Retry performs one immediate REST request, does not refresh siblings, and schedules no further work.
There is no Cards polling, timer, automatic retry loop, trailing refresh, sequence ledger, acknowledgement, replay, persistent cache, or global refetch.

### Losing the selected detail

A current-owner selected-detail 404 is the exception: it aborts and removes every selected record/history/entry/diff owner, clears all accepted selected-card state, and installs fresh non-retryable typed absence while retaining route identity.
Late completions cannot repopulate cleared state, and selected-card invalidation/reconnect admits no read until a new explicit route fetch succeeds.

Displayed “Diff vs current” browser requests follow the [exact source-derived request identity and currentness contract](operator-ui-contracts.md#exact-displayed-current-diff-request-contract).

### When a record can be empty

In the non-bootstrap empty cases below, 404 means only the exact strict
`{error:'card_record_not_found',cardId,name}` matching the requested card and name.
Card-not-found, definition-not-found, any other 404 body, and every other failure remain errors.
Bootstrap absence is canonical corruption and never empty.

| Request state and outcome | CardStore result |
| --- | --- |
| Initial bootstrap record 200 | accept content |
| Initial bootstrap record 404 | initial error, with no accepted value |
| Initial non-bootstrap record 200 | accept content |
| Initial non-bootstrap record 404 | successfully accept empty |
| Any refresh 200 | accept returned content and clear stale/error |
| Refresh 404 after accepted content, for any record | retain exact content stale, expose the refresh error and exact Retry |
| Refresh 404 after accepted empty non-bootstrap record | accept unchanged empty successfully and clear transient stale/error |
| Any non-404 refresh failure after accepted content or empty | retain that exact accepted state stale, expose the refresh error and exact Retry |

An initial non-404 failure is an initial error; the bootstrap record has no accepted-empty state.
Accepted content is carried self-contained in every later open or discarded current artifact, so a refresh 404 cannot authorize discarding previously accepted content.
A non-bootstrap record already accepted empty still represents the same absence after another 404, so that refresh is successful unchanged-empty.
This table governs record responses while active detail exists; clearing records after parent-detail 404 is selected-card teardown, not changed record-404 interpretation.
Independently invalidated hierarchy/detail surfaces expose card inaccessibility without inventing authored content.

### Revealing the route in the tree

On a cold store, route reveal loads each required ancestor-parent slice in order and follows an edge only when the containing accepted non-stale slice represents it.
A stale or failed required slice stops traversal without consuming obsolete membership or auto-retrying.
After a relevant ancestor slice is successfully replaced, CardsView invokes the existing reveal action once; that action may continue through newly represented idle descendants, sharing exact in-flight owners, and is bounded by the [exact card identity contract](#exact-card-identity-contract).
An irrelevant branch replacement does nothing, and a failed-stale ancestor waits for explicit Retry.
Successful detail or detail retained after non-404 refresh failure may remain visible while an absent or stale represented edge leaves the selected tree row and Path unrevealed.
Detail 404 instead clears the selected-card resource scope while neither clearing nor certifying hierarchy.
A direct route outside the current grammar makes no detail read, is not accepted or normalized, and exposes the same explicit not-found/**Back to Cards** recovery state.
Root/current-invalid routes clear route ownership and supersede reveal without cancelling shared hierarchy work.
Route-required reveal takes precedence over collapse intent only along represented edges.
`CockpitView` keeps the tree beside the center pane even on narrow screens. The tree and selected card detail scroll independently, with no combined Cards scroll.

### Paired runtime observations

A runtime frame is only a lossy trigger to repeat the paired runtime REST reads; it supplies neither response data nor age or provenance.
RuntimeStore accepts the independently sampled `GET /api/state` and `runtime.status` results together only when both succeed for the current request epoch. This is one browser acceptance, not one server-side sample.

Before acceptance, observed lifecycle and current work are unknown. After acceptance, `runtime.status` supplies observed lifecycle (`runtime`), current-card selection (`currentCardId`, including null for no observed selection), and workflow positions (`actorRuntime.cards`). Null `/api/state.runtime` makes its auxiliary PID and start time unavailable; it does not establish stopped lifecycle, absent selection, or absent workflow position.

RuntimeStore distinguishes initial loading or failure from refreshing an accepted pair. An ordinary refresh failure retains the pair and its browser acceptance time. A validated authorization denial from either read of the current epoch takes precedence over retained orientation until a pair succeeds. The browser has no runtime callback-provenance or age-derived stale model; a socket condition alone does not make the REST observation stale.

### Common socket grammar

Browser-to-server input is limited to strict live-sync subscribe/unsubscribe frames; Analyst input uses REST only.
Server event egress contains only the strict `status` connected envelope, with content exactly `{event:'connected',timestamp,clientCount}`. It has no activity, error, message, thinking, or open member. Live-sync subscribed/invalidate frames are separate strict observations.
Every server envelope and content variant is an exact strict object: an undeclared key is structurally invalid.
The server-egress parser returns a validated server value or throws for structurally invalid, unknown, malformed, or wrong-direction input; unknown events are never dispatched through a generic envelope path.

The only unscoped invalidation resource is `runtime`; `timeline`, `files`, and `processes` are not wire values.
Ordinary Cards freshness uses only [scoped identities](#which-cards-reads-a-write-can-refresh), never a card-history activity payload carrying changed fields.

## Authored records and current selections

Record document number, mutable record revision and selecting head UUID are
different identities. Current baseline/draft state is not accepted history. Each
mutation freshly admits its exact linked card and consumes its exact owner head;
earlier reads or displayed permissions grant no later write authority.

### Notification selection and lifecycle

Every durable card requires ordered `pending_notifications`.
Backlog, changed, running, blocked, and stopped lifecycle state permits enqueue, while done, failed, and cancelled require an empty list and reject enqueue with `terminal_card`. For a currently owned activation, lifecycle permission is necessary but not sufficient: after its result or cancellation winner is synchronously claimed, enqueue rejects with `activation_closed` before a card append even while durable status can still be running.
Unrelated mutations preserve the list. Cancellation and done or failed publication clear it; BLOCKED activation settlement also clears it before publishing blocked.
Reopening supported statuses to changed uses only the supported `setStatus('changed')` transition; no actor callback or lifecycle-repair authority exists.
No `next_role`, retry count, reviewer phase, recovery cursor, or autonomous-round counter exists.

### Record URLs and mutation admission

Agent authority uses `capabilities.format_version: 3`: selected tool AND matching
direct-resource clause AND ordinary functional/runtime admission. Card/record scope
unions are self, immediate children, strict descendants (not self) and all, evaluated
against fresh canonical membership. Globals have no relative anchor and accept only
all. Scope and record pattern must match within the same clause; no cross-product
of separate clauses is allowed. Exact-target checks run at the consuming owner's reached
boundary: after the canonical current selection validates the requested terminal card and
before any additional protected history or record content is read. A denied reached target
refuses without that read. Missing, unlinked and below-tombstone targets are absent, not
denied. Card version history, version and diff reads support an authorized reached terminal
tombstone as their target, while still selecting the requested version or diff pivots;
live record reads treat that tombstone as unavailable after the grant check. Default Manager owns self
status and immediate-child briefs; child assignment-change proposals return BLOCKED for parent acceptance or
rejection on that same inactive child. Parent amendments cannot weaken upstream
obligations; root decisions reach Analyst/operator. Deliberate custom grants,
including self bootstrap drafts, remain legal.

The [direct-object matrix](../reference/configuration.md#direct-object-capabilities)
defines each builtin's resource: card inspection/history/control, record history,
mixed record/workspace file operations, optional Webfetch saves and targetless
global/control/process/MCP surfaces. Collections filter before totals/cursors and
related summaries; exact denied targets refuse. Creation targets the existing
parent; deletion authorizes every supplied root before its normal cascade preflight.
All does not grant missing tools, grandchild activation or ownership takeover.
Automatic bootstrap/record/descendant feeds and broad global evidence are workflow
inputs, not direct scoped reads. This policy is neither an information-flow sandbox
nor containment of trusted shell agents. Action outputs, initializers, hooks and
internal publishers retain their explicit non-model owners.

Authored records have exact owner heads named injectively from safe record names and immutable accepted predecessor documents.
Card-type declarations provide ordered metadata hints and exactly one bootstrap; an undeclared valid name resolves deterministically to Markdown with schema `authored-record.v1`.
Each record owns `records/record-<stem>.json`. Opening, editing, closing, and discarding advance its mutable revision on actual mutation. The head contains the sole current draft and latest accepted reference; accepted bodies live only in immutable `records/accepted/<UUID>.json` documents. Public `v=N` selects exactly an accepted document version, never a draft transition or mutable head revision. Accepted document versions are consecutive from 1, independently of mutable revision; absent selectors are not found, not rounded to a nearby acceptance.
Discard clears the draft while preserving the accepted selection. There is no retained open/edit/discard or draft history.
The schema string is opaque identity/guidance and never executable validation.
Card creation first publishes the bootstrap's accepted document1, then its selecting
head. Child acceptance records the actual creating card-agent (including its author
card), global agent or external credential
holder; project bootstrap is runtime/bootstrap and synthetic discard is runtime/
repair. Optional heads remain absent until mutation; empty-after-discard is distinct
from absence. Startup validates records at their owning consumption scope and
creates no missing authority.

The reusable current URL is exactly `record:///<name>?card=<card-id>` for read, write, and edit; ordered `&v=N` is explicit read-only history.
Extra parameters, historical mutation targets, fragments, noncanonical versions, and old head-token forms are rejected inputs.
For `write` and `edit`, malformed URL/encoding/identity/version and historical targets return the strict `record_mutation_invalid_target` failure with only the requested `operation` and a fixed safe diagnostic, before card or record I/O. A selector is always explicit, including for the root: `record:///status.md?card=project`; no current-card inference or URL normalization exists. The ordinary failed tool result settles the call and permits correction in the same activation; rejection neither mutates a record, propagates a change, nor marks a record written. Ordinary conversation settlement and Analyst error auditing still publish their own evidence and can themselves fail fatally.
After target validation, mutation consumes the canonically reached card and the actual
bound compiled capability, checking every required tool and its relationship/name
clause together. It never reconstructs permission from an agent name or session string.
Every denial precedes definition and record-state I/O.
Only an authorized request resolves the definition and classifies current/open-conflict state; the reached card is ordinary call-local data, not write authority, and each later public open/edit/close/discard freshly admits the current card.
Requirements govern entry and acceptance, not free-name admission.
Self card-agent mutations resolve or open the current cycle and leave a draft,
including an expressly configured self bootstrap grant. Framework preparation,
close and discard use the same compiled self grants. Already-admitted own-draft
work may settle during cooperative Pause, with current owner/node, compiled grant
and cancellation/halt checks intact; the next provider dispatch remains gated.
Nonself mutations directly accept any matching record, not just brief.md. For
nonself acceptance the bound runtime entry requires
the actual current caller/node, open admission, no cancellation/halt, no collecting
GC or overlapping native work, and no active/paused/settling target owner. Durable
RUNNING refuses even without an owner. BACKLOG/CHANGED/BLOCKED/STOPPED are eligible;
DONE/FAILED need a separately legal explicit reopen; CANCELLED refuses. Another
card's draft conflicts and is never adopted/discarded. Nonself acceptance never
enters caller draft tracking. After known acceptance only BLOCKED becomes CHANGED;
other eligible statuses remain unchanged. The strict `card_acceptance` result carries
the closed accepted selection, exact head UUID/revision and honest known propagation
disposition. There is no implicit activation, notification acknowledgement or replay.
An admitted first mutation publishes the exact record head only after its owner
establishes absence. An existing path object is never absence.
Analyst mutations reject an existing workflow draft and directly publish one accepted document, then one head selecting it and clearing draft, advancing revision once. Successful acceptance invokes existing record-specific changed propagation. Successive corrections while CHANGED remain admitted without activation; each success can produce fresh target/ancestor notices, without repeated changed transitions or cross-edit deduplication. Webfetch retains read-only pre-network preflight and fresh final admission.
The input schema rejects an empty `old_string` before execution. During execution,
no match returns `record_edit_old_string_not_found`; multiple matches without
`replace_all: true` return `record_edit_old_string_multiple_matches` with the
actual `occurrences` and `replace_all_required: true`.
These and invalid-target, denial, absent-content, open-conflict, unchanged, empty-result, and current-state-unavailable outcomes are strict structured failures; there is no recoverable stale result. Existing non-publication card/classification read failures return `current_state_unavailable` with restart required, not invalid-target. Unexpected mutation errors and publication uncertainty retain their escaping boundaries; no failed result is fabricated after an uncertain effect.

### Record entry preparation and acceptance gates

Every agent-node requirement is `{mode:'clean'|'continue',gate:'exists'|'updated'}` and must match the node agent's compiled self record write/edit capability so framework close has valid attribution. The exact action stdout binding has its separate declared authority.
`clean + exists`, `clean + updated`, and `continue + updated` require the direct `write` tool; `continue + exists` may omit it unless the node selects initialization.
Neither `edit` nor `webfetch` substitutes for `write`, and a record-targeted Webfetch additionally requires both `webfetch` and `write`.
::: v-pre

Declared non-bootstrap records may define optional/null `initialization:{format_version:1,template}`. Nodes select an ordered duplicate-free `initialize_records` list independently of completion requirements. Each selection requires a declared initializer and matching self record `write` capability. Old `{content,at}` input is rejected. The narrow template host admits `cardType`, `cardId`, `cardTitle`, `nodeId`, `recordName` and existing direct fragment includes; unavailable/malformed macros or nested includes fail compilation. Within record initializer declarations, `card_types.<type>.records.<name>.initialization.template` is the literal content path; `${NAME}` remains literal, including in fragments. The [configuration reference](../reference/configuration.md#owners-and-selected-input) owns the complete environment-expansion boundary. Inserted values are never reparsed. `{{...}}` is template syntax, not literal Markdown.

:::

At selected node entry, initialization precedes ordinary requirement preparation:

| Mode / state | Preparation |
| --- | --- |
| Selected initializer, absent exact head | Render once and publish current-only nonauthored baseline document 0, head revision 1. |
| Selected initializer, any present head | Do not render or publish, including baseline, draft, accepted and established empty-after-discard heads. |
| `continue` requirement | Preserve current state; opening is not implicit. |
| Explicit `clean` requirement | Discard an open draft; open from an existing baseline as draft0/target1, otherwise empty draft for accepted n+1 (or 1). Preserve accepted backing; never rerender. |

Creation, startup, reads, free writes and configuration replacement never initialize automatically. Complete card-type definitions select their own initializers without per-field overlay; compilation freezes templates and fragment closure for the process. Replacement affects only future absent-head entries. Existing-YAML init does not upgrade definitions. Lean selects a neutral unassessed starter for each node's own required record. The other profiles select brief-relative status starters at responsible work nodes and neutral, unassessed review starters at review nodes, including both architecture reviews in `classic-typed`. Bootstrap briefs are excluded. Starters do not satisfy authored completion or acceptance; review still requires a fresh assessment. There are no mandatory headings or engine-special record behaviors. Configurable record initialization is delivered at selected node entry, not by a card-creation hook.

Record heads use strict `format_version:3`, including previous slots. A nullable baseline contains `version:0,created_at,content,content_sha256` and cannot coexist with a draft or acceptance. Opening consumes it into draft `version:0,target_version:1`; an ordinary changed nonempty edit advances the draft to its target. Untemplated drafts start directly at 1; clean after accepted n targets n+1. Integrity hashes remain, but no seed fingerprint or `unfilled` flag exists. Accepted artifacts use format 6 with discriminated author and consecutive document numbering independent of head revisions: first acceptance 1, next 2 regardless of intervening opens, edits or discards. Direct Analyst acceptance of changed baseline content creates accepted1; bootstrap and repair supplied content remain factual accepted1, never v0. A bound completed output-capable action may accept equal baseline or accepted text as new factual output, without relaxing agent no-op rejection.

`exists` requires non-whitespace positive-version effective authored content; baseline0/draft0 cannot borrow eligibility from accepted backing. `updated` additionally requires a different head identity and mutable record revision above the baseline captured **after** initialization and explicit clean/open preparation. Initialization/opening alone satisfies neither gate. Ordinary A→B→A edits retain revision-based eligibility; no text fingerprint certifies authorship or adequacy. The same predicate governs required/free-draft finalization and close. Gate rejection uses ordinary corrective diagnostics; meaningful adequacy remains validation/review work.

Initialization is not an agent write or progress event and is not added to the activation-written set. Known-success baseline publication uses the existing advisory invalidation hint. Current-only baseline/drafts are not immutable history promises. Discard clears the draft and preserves any accepted selection. Only a record without accepted backing is left with an established empty head, never absence or resurrected v0. Accepted history/URLs remain accepted-only v>=1; current effective reads expose baseline0 without a fabricated history URL. Current projections carry real head UUID/revision; historical accepted projections carry null head/revision (including bootstrap/repair) and factual immutable version/entry/provenance. Current HTTP fields remain nonnullable; history HTTP omits mutation revision. VFS/tools expose historical revision/head as null. Authorized Analyst edits suppress later initialization, while existing open workflow drafts still conflict.
Reviewer currentness pairs every selected subtree card's `head_id` with current `version_seq` (including queue-only traffic), and every included descendant record's head identity/revision with accepted source version/entry identity or absence. Equal displayed revisions alone are not freshness. Inventory messages show card selection stamps; on-demand messages do not. Neither reclassifies old authored review as a new verdict.

After all acceptance checks, the framework closes eligible open requirements in declaration order and then other eligible activation-written open records in record-name order.
A graceful non-accepted settlement discards activation-written drafts in that same deterministic name-local manner before generic surface cleanup. Ordinary correction retains them; stale review refresh discards them and prepares the requirements again.
Once accepted close begins, a failure is not compensated: the committed prefix remains and no later record is handled.
Publication-unknown permits no follow-up effect.
A hard crash loses the activation-local written set: requirement drafts are handled only by a later node holding that exact requirement, while a free draft remains directly readable, conflicts with Analyst mutation, and may be reused and closed only by a later same-name glob-authorized activation; otherwise whole generated-state reset is the sole resolution.
No scan, catalog, warning inventory, adoption, or selective repair exists.

`webfetch` saves preserve destination identity in `write:{kind,data}` rather than nesting a tool-result envelope.
Plain relative, `project:///`, admitted `tmp:///`, admitted `system:///`, and admitted `cardwork:///` destinations use `kind:'workspace_file'` and `data.destination_kind` of `project_relative`, `project_url`, `tmp_url`, `system_url`, and `cardwork_url`, respectively. A record destination uses `kind:'record'` and mutation data containing `revision`, reusable `current_url` and nullable latest `accepted_version_url`, never an immutable draft URL.
A save rejection is the one top-level failed tool outcome.
Audited Analyst record Webfetch runs cancellation/readiness, read-only mutation preflight, exactly one HTTP fetch, cancellation/second readiness, then fresh full mutation admission.
An invalid-target error, tool/glob/lifecycle denial, open conflict, or unavailable canonical parent at Analyst preflight performs no HTTP request; invalid-target audits `error`. Readiness or admission loss after fetch discards fetched bytes and performs no mutation.

Card Webfetch bypasses filesystem authorization for `record:///` saves. Before HTTP and again at mutation, the Supervisor checks the bound caller and live node, then shared record mutation admission verifies that both `write` and `webfetch` grant the target card scope and record name. Malformed or historical record targets fail before HTTP as a single failed tool outcome. Cancellation and publication uncertainty propagate rather than becoming tool failures.

## Card history, membership and publication

Card state uses `card-head.json`, selecting one immutable `card-history/<UUID>.json` ordinary snapshot or final non-root tombstone and ordered pending UUIDs in `mailbox/<UUID>.json`. Its `version_seq` and `updated_at` are current mutation facts, advancing on every successful queue mutation as well as ordinary publication. Ordinary payloads omit pending messages and current revision/time; immutable metadata supplies historical revision/time. `history_version` derives from the selected ordinary reference. History 1 → enqueue/current 2 → removal/current 3 → ordinary 4 retains only [1,4], with predecessor 1; historical 2/3 are not found. Catalog totals count entries, not revision maxima.

### Previous selector publication and exact head identity

Every card/record head has required UUID `head_id`, newly generated for each publication, not derived from revision or immutable artifact identity. Current card detail, current record metadata/content, current-side diffs, Files current `card.json`, tool observation stamps and record mutation success expose that identity alongside revision. Historical accepted projections have no current head identity; their immutable entry/version provenance is unchanged. Ordinary mutations still freshly consume current state, without a carried write token or new CAS admission gate.

Every card head, record head and conversation index publication maintains exactly one deterministic sibling: `card-head.prev.json`, `record-<stem>.prev.json`, or `index.prev.json`. This includes initial publication, queues, draft edits/discard, tombstones and compaction. With owner-established current authority: unlink exact prev (only this unlink's ENOENT is accepted), hardlink current to prev, fsync the parent directory, then publish current using the existing fresh exclusive UUID temporary/write/fsync/close/rename/parent-fsync sequence. Explicit owner-established absence clears prev and fsyncs the parent without link before initial publication. Missing established current never becomes initial by fallback.

Normal readers and publishers never read previous content, automatically restore it, or discover history to regenerate a head. The slot is reserved for stopped/excluded/backed-up/consented exact-target `saivage repair`. Unlink/link failures stop directly; slot directory-durability errors and ordinary publication uncertainty are fatal before follow-up, retries or cleanup. Hardlinks on the supported Linux filesystem are required, with no copy alternative. The sequence is nontransactional: interruption can leave no prev, prev equal to current, or old current; no usable prior selection is guaranteed. Shared-inode damage and a previous queue-only head selecting the same damaged artifact limit its usefulness. Strict startup remains strict.

Required head UUID was independently incompatible adoption; its pre-policy outer
version1 retention is a historical exception, not permission for reuse. Missing
identity fails strictly. No migration/probing/normalization/compatibility path or
binary-only downgrade exists. The [reset/external-migration decision](../runbook/state-adoption.md#choose-the-operation)
is separate; source completion authorizes neither deployment nor adoption.

Current reads strictly validate exact heads and selected ordinary/accepted documents, not their entire predecessor chains. Pending bodies are read only when consumed. Historical selection follows committed exact UUID references with strictly decreasing source revisions until the exact selector or established absence; full catalogs traverse to initial card version 1/null or accepted null and reverse to ascending order. Every reached identity, document, link and hash remains strict: missing/malformed referenced data fails, never skips or promotes a predecessor. Live mutations enforce exact current +1 admission from the fresh head, not history length. No persistent index, filename guessing, directory scan, retained admission registry, check-once trust, or startup certification of unconsumed history exists.

Every notification producer supplies one fresh UUID, used unchanged for document identity, stored notification, pending reference, receipt and selected-ID removal; reference/document/card identity must agree. Duplicate pending references fail. Source/content/created time remain unchanged, and repeated CHANGED edits produce distinct notices. Enqueue first-publishes the message then replaces the head selecting it; only known head success permits receipts/hints.

Only recipient delivery adds a label. Each selected notice becomes one ordinary user message: a JSON object rendered as text, with a fixed label identifying the queued card notification channel as its only key and the exact body as its quoted string value. The renderer adds no source, ID, urgency or other queue metadata. Neither stored content nor the sender's receipt body includes this framing. Delivery appends the messages in order before fresh-read exact-ID pointer removal, preserving later equal-body notices with different IDs. Duplicate delivery after dirty shutdown in that window is accepted; no receipts, deduplication or reconciliation are added. Publication uncertainty forbids follow-up removal or other effects.

Ordinary mutations first-publish their snapshot then replace the head while preserving pending pointers. Terminal DONE/FAILED/BLOCKED settlement and cancellation select lifecycle and empty pending in the same head replacement; ordinary Stop preserves pending. BLOCKED may subsequently receive messages. Tombstones select empty pending and preserve pre-delete mutation revision/time, which can exceed predecessor source revision. Parent membership alone grants child reachability after complete initial publication. Delivered/cleared/unselected documents remain physically present, ignored forever and inaccessible through supported APIs; neither pending selection nor head has retained predecessors. This is pending-only reachability, not physical erasure or queue history.

Each parent snapshot has two required duplicate-free direct-child arrays with the same set and length.
`child_membership` is monotonic link chronology and grants reachability; `active_child_order` is the complete committed sibling sequence, which can differ from link chronology.
Both retain tombstoned IDs because deletion is child-owned.
The immediate hierarchy reads each membership child exactly once and filters the committed sequence to live children; this filtered subsequence is the sole semantic sibling order.
`CardRecord` has no `position`.
Creation appends the newly published child to both arrays in one parent version; `child_link` changes exactly `['child_membership','active_child_order']` with runtime provenance and no piggyback fields.
For example, with link chronology `[a,b,c]` and a retained sequence `[c,a,b]`,
tombstoning `a` shows `[c,b]`; linking `d` next shows `[c,b,d]`.

Planner and Analyst have no live reorder binding. Direct live publication rejects `reorder`, even for a transition that would be valid in history.
Strict predecessor validation still accepts historical `reorder` transitions only with unchanged `child_membership`, a nonidentity, duplicate-free permutation of the complete prior sequence, `changed_fields: ['active_child_order']`, exact runtime metadata and no piggyback field.
Generic card patches cannot carry either relationship field.
Historical `get_card_version` section `children` deliberately pages the selected immutable row's complete stored carrier, which may include retained tombstones; it performs no child-liveness reads and makes no current-liveness claim.

Analyst deletion takes a non-empty list of requested card IDs. After argument admission and the intervention-readiness check, the Analyst adapter checks explicit IDs in input order, including duplicates and descendants covered by another requested ID. For each ID it rules out `project`, checks exact live existence, then checks direct-object authority. It does not walk subtrees or require separate grants for implicit descendants. A missing or unauthorized explicit target denies the request before `CardService` enters deletion, even if an earlier admitted target is running.

Once all explicit targets are admitted, `CardService` strictly consumes the complete active linked tree. Corruption in that projection, including outside the requested subtrees, can escape before an otherwise applicable running veto. The owner then visits the union of the requested active subtrees, starting from the minimal roots. It does not descend into tombstoned or unlinked namespaces. A running member anywhere in the union vetoes the entire deletion before publication, and the denial identifies that member.

On successful preflight, publication proceeds child before parent, with disjoint roots and active siblings ordered by code-unit card ID. Each immutable tombstone is published before its selecting head. Deletion effects, including card and runtime hints, follow only known successful publication. Failure stops the sequence; publication uncertainty authorizes no follow-up. Every possible committed prefix remains hierarchy-valid.

### Mutation authors and live deltas

The [shared vocabulary](#exact-card-history-vocabulary) covers more than immutable history.
Persisted `change.changed_fields` accepts surviving card field names, with `__deleted__`
reserved for deletion and required as the sole tombstone change field. A removed
name is invalid even if the selected payload itself is valid. Queue-only changes
publish the head; ordinary immutable changes omit the internal `pending_notifications` field.
An `update` records the configured editing agent. A `delete` records the
configured Analyst for an internal request or `external:<principal>` for an
external one. This is [operation authorship](#analyst-operations-and-external-clients),
not proof of a person or session. In `src/application/analyst-mutation-services.ts`,
`delete` passes `operationActor(this.author)` from `src/schemas/operation-author.ts`
to `CardService.deleteSubtrees`. `versionChange` uses that actor for **every**
published tombstone, including implicit descendants. The surface is always
`runtime`; all other change families use runtime actor and runtime surface.

Planner edit changes only title. Card ordering remains committed sibling order;
activation remains explicit, independent of provider priority and notification urgency.
`CardService.editCard()` exact-reads and prunes value-equal fields before any effect; an empty effective patch returns unchanged in every admitted status.
A real backlog/changed/stopped delta appends only the update.
A real blocked/failed delta calls public `setStatus(id, 'changed')`, whose nested fresh business read owns transition admission and status publication, then appends the metadata update from the returned changed card.
If that second publication fails, the completed changed-status prefix and its ordinary effects remain; the error escapes without reread, retry, rollback, compensation, notification, or artifact inspection.
Generic status targets are only running (from backlog/blocked/changed), changed (from blocked/done/failed), and cancelled (from backlog/running/blocked/changed/stopped/failed); running-to-changed is not an operation.
Running/changed preserve notifications. Cancellation clears them; only a nonempty
queue adds `pending_notifications` to the ordered **live** delta.
Supervisor running-to-stopped and STOPPED stopped-to-running remain disjoint fixed-reason status families.

### Exact card history vocabulary

These are **shared transition kinds**, not the set of legal ordinary history entries.

<!-- saivage:value-contract:card-change-vocabulary:start -->
```text
vocabulary.card-version-change-kind = {"members":["child_link","delete","git_source","notification_enqueue","notification_remove","reorder","status","terminal","update"]}
```
<!-- saivage:value-contract:card-change-vocabulary:end -->

| Publication | Change |
| --- | --- |
| Initial ordinary snapshot | null |
| Subsequent ordinary snapshot | `child_link`, `git_source`, `status`, `terminal` or `update`; `reorder` only when consuming history |
| Tombstone only | `delete`, with sole field `__deleted__` |
| Head change without history | `notification_enqueue` (also publishes the mailbox body first) or `notification_remove` |

### Terminal settlement and immutable deltas

Terminal completion is owned only by a non-cancelled activation outcome on a running card.
Done/failed/blocked results are respectively `DoneResult`, `FailedResult`, and `BlockedResult`; there is no rework result variant.
Apart from `workflow-result`, `BlockedResult` admits three runtime causes: primary `content-policy-refusal`, native Git `git-workflow-blocked`, and `{kind:'compaction-summary-blocked',summary:'Internal conversation summarization was blocked by the provider after bounded recovery. No further automatic retry was attempted.',session_id,summary_input_id}`. The latter requires a canonical owning conversation session and UUID summary-input identity, has no content-policy marker/evidence URL, and is invalid in DONE or FAILED.
The outcome summary must equal its result summary.
Publication always assigns `status_text = summary`, `status_text_updated_at = settledAt`, and empty notifications.
Done has null error and completion equal to that timestamp; failed has error equal to summary and the same completion; blocked has error equal to summary and null completion.
The live ordered delta is lifecycle, then each actually changed status companion,
then notification clear only for a nonempty queue. Its `change_summary` is those
names joined in order plus ` updated`. For both `status` (including cancellation)
and `terminal`, `ordinaryChange` in `src/persistence/card-files.ts` filters out
`pending_notifications` and recomputes the immutable summary from the remaining
ordered fields. Neither the queue nor its clear appears in ordinary history.
Every family rejects relabelling, wrong provenance/reason, wrong or reordered deltas, and piggyback fields.

## Workflow engine

The engine executes the compiled graph one node at a time. This chapter owns
actor failure, graph transitions, corrective admission and record acceptance;
[configuration and profiles](#workflow-configuration-and-shipped-policies) own
source selection and shipped responsibility. Graph position is live state, never
a durable resume cursor.

For example, suppose an agent at ordinal `0` submits a whitespace-only
summary. With a correction available, the call fails but the agent continues
in task `0`. If its corrected submission passes all checks and the outcome
points back to the same node, the call succeeds and **task `1`** starts.
Same node and session, different task and fresh budget. Neither call
finished the card.

For setup rather than execution, see [compiled participants](#compiled-graph-and-named-participants)
and [skill selection](#explicit-skill-selection). For the distinction between
a rejected submission and an unsuccessful assignment, compare the
[task budget](#exact-node-corrective-budget) with [ordinary child failure](#ordinary-failure-or-a-missing-prerequisite).

### Node entry and acceptance

Activation sends the configured `BACKLOG | CHANGED | BLOCKED | STOPPED`
entry event from the parked ready state. Entry starts the first task at
ordinal `0`. Promptless BACKLOG, CHANGED and BLOCKED entries add no transition
message; STOPPED supplies a fixed discarded-position notice and required
prompt to a node run by the configured notification recipient.

The following path is for agent nodes. Action nodes create no agent session.
Nodes using the same agent on one card reuse its stable session; changing
agents selects the destination agent's card session. Before any record,
notification or ingress effect, the compiled process and node select the
unaltered full node prompt for the activation-local prepared block. It is
not appended. Entry appends the activation marker, applicable notification
or reviewer context, then any immediate transition context. Nonrecipients
never receive or remove queued notices at entry or continuation.

After an agent predecessor, ordinary and pending-notification routes both
start the handoff with one compact JSON object: source node, accepted
outcome, ordered immutable accepted record URLs and the previous agent's
complete summary. Only the array selects required versions. It may be
empty or include earlier acceptances; a citation alone selects nothing.
An action predecessor supplies its action observation instead. Any edge
prompt follows separately, then any selected typed inputs in a final message.

The destination receives this handoff once at entry. It can recur as history,
not prepared context. Accepted facts, evidence and applicable instructions
still matter, but neither old rows nor summary prose select graph position.
Each node prepares its own text and generated contract.

#### Submitting a candidate

`AgentExecutor` passes the generated `contractDescription`, not the tool
array, to workflow prompt rendering as the sole agent-template authority for
the result contract. Separately it appends generated `emit_result` once,
last, to the named agent's ordered operational tools and pairs it with
`EMIT_RESULT_POLICY_TEMPLATE`. The global Analyst has its operational
surface unchanged and no `emit_result`.

`ConversationLLMActor` decodes arguments, leaving malformed JSON as a raw
string. `AgentExecutor` requires a non-null, non-array JSON object and
applies strict `nodeResultSchema` to the arguments alone: exactly
`{outcome,summary}`. The outcome names a configured edge and the trimmed
summary must be nonempty and [within the limit](#exact-terminal-result-limit).
Native Git correction instead allows only `source_ready`, `blocked` or
`failed`; `source_ready` requires writer settlement and correction verification
before the compiled return. A valid submission is not yet accepted.

#### Checking a configured outcome

For any schema-valid recipient submission, even a nonterminal one, pending
notices take precedence over node acceptance. If none are selected,
`acceptCandidate` can still return the **same unsettled call** for reselection:
notices can arrive while native preparation or verification awaits. A positive
recipient recheck there leads back to selection without a terminal claim.

Where native source preparation or verification applies, the agent path
settles writers, checks activation and node ownership across waits and
rejects changed required or written record heads. Source verification does
not replace [review applicability](#review-inputs-and-promotion).

1. Required agent records need eligible authored content, not absence,
   empty content or document 0. `updated` requires both a different head
   UUID and a strictly higher revision than the entry baseline (above zero
   for absence). Correction doesn't reset that baseline.
2. Check any current reviewer snapshot and applicable prior review, including
   whether this settlement would change the reviewed assignment.
3. DONE requires every descendant to be DONE or CANCELLED. For terminal
   routes, `current` selects this visit's result. `latest_node` requires
   a result accepted at the named predecessor in this activation. The
   latest such result must pass any applicable review checks. Promotion
   does not change the terminal source node's ordered record exports.

#### Claim, close and settle

Only now does a **nonrecipient DONE** route synchronously test for pending
context, without reading the notices. If empty it claims the terminal result,
after which enqueue is denied. Otherwise it selects the compiled conditional
event to the recipient **without** a terminal claim. This choice precedes
record close and any intervening await. The conditional route still accepts
the real outcome and records for handoff. Notices, including arrivals during
close, remain queued for recipient entry.

Other terminal routes also claim synchronously before close. On accepted
agent routes, including intermediate edges, the node claims the handoff,
closes required records in order (reusing existing acceptances as applicable),
then other written records by sorted name. Only required selections enter
the handoff array. Accepted tool settlement precedes node-local cleanup;
terminal publication belongs later to the Supervisor through the exact
activation owner. A close failure stops at the committed prefix;
[publication uncertainty](#failure-ownership) permits no follow-up.

`AgentExecutor` wraps direct `toolSucceeded` or `toolFailed` decisions in
`executedNoneSettlement` (origin `executed`, evidence `none`):

- Acceptance, including a nonrecipient DONE conditional route: `{success:true,data:{accepted:true}}`. Acceptance need not claim a terminal result.
- Malformed arguments, record or other gate violations (including incomplete descendants), stale reviewer context, or corrective budget exhaustion with a pending call: `{success:false,error}` without data.
- Recipient pending-notification correction only: `{success:false,error,data:{reason:'pending_notifications'}}`.

Both failures require a nonempty error. Admitted corrections use
`appendToolResult` to continue in the same logical node, session, baseline
and role under [one shared budget](#exact-node-corrective-budget). Acceptance
and pending-call exhaustion use `settleToolResultWithoutContinuation`.
Both paths use `settleToolActionOutcome`: check constructor identity, project
data, parse strict generic `ToolResultSchema` and serialize canonical bytes
before append. Neither settlement nor retained conversation validation
parses an `emit_result`-specific data union. Pairing, policy and evidence
checks remain strict.

#### Taking the next edge

`BaseActor` clears the settled task slot before invoking the task callback.
The `CardProcessActor` result consumer stages the accepted result and sends
its event. Every selected self-edge re-enters the node. On continuing execution,
the transition precedes entry into one fresh node task.

The first node starts at ordinal 0. Each node-to-node transition advances
the ordinal once (`0 -> 1 -> 2`), even on a self-edge. Neither the lifecycle
entry bridge nor corrective feedback within a task consumes an ordinal.
The generated native Git correction node counts like any other node. Live runtime
`executionOrdinal` is a required nonnegative safe integer. Neither it nor a
state ID is durable. Terminal completion depends on actor checks, not a
provider terminal phase.

On notification interruption, pending native Git correction takes priority:
`native:correction` enters or re-enters the correction node. Otherwise, a
product node takes `notification:interrupt` to the STOPPED entry's target,
which can be the same node. An interrupted correction node with no correction
pending returns to that target via `native:verified:STOPPED`. Unlike STOPPED
entry, `notification:interrupt` keeps the boundary activation and describes
the interrupted node.

The retiring consumer sends the selected event synchronously. The installed
successor waits for Supervisor settlement before preparing any execution
effect. If activation interruption takes over, the successor does not execute.
`BaseActor` neither parks nor restarts for this handoff.

#### Review inputs and promotion

The descendant message precedes the transition at entry. Inventory lists
descendants with card stamps and accepted record pointers or absence;
on-demand delivery substitutes a fixed navigation cue even for an empty tree.
Both capture the same private ordered root-inclusive snapshot. At current
acceptance, every agent node with `descendant_context` compares that snapshot
with fresh selections, not messages. Even with `require_unchanged_until_accept: false`,
a mailbox-only change can make the review stale because the comparison
includes current card head UUIDs and revisions. Missing required bootstraps
or corrupt consumed inputs fail.

On stale rejection with a re-arm remaining, the runtime discards activation-written
drafts, reprepares records and captures a fresh snapshot and message in
the same mode. Failed result, any recipient notifications, refreshed message
and correction append in that order. Only known append success permits notice
removal and snapshot replacement. Identical cues can accompany different
selections as the same node continues.

The correction directs the reviewer to recreate required records, but refresh
replaces the input snapshot, not the node-entry baseline for `updated`.
The gate checks neither a post-refresh write nor a new accepted version.

For example, suppose a custom `continue/updated` review on `project` starts
with nonblank accepted `review.md` v1. The reviewer writes a draft, then a child status
changes before `emit_result`. Discarding the stale draft leaves v1 closed
with a different head UUID and a higher revision than at entry. If the refreshed
inputs stay current and all other gates pass, a second `blocked` result can
export `record:///review.md?card=project&v=1` with a new summary and no further
write. That does not make v1 a fresh verdict. Without accepted backing, discard
leaves no eligible content. With `clean/updated`, preparation reopens an empty
draft over v1; the same resubmission fails until the draft has eligible content.

For later terminal `latest_node` promotion, the **original review node's**
`require_unchanged_until_accept: true` enables both the applicability check
and the guard against closing a new assignment in the same settlement.
With `false`, neither of these two promotion checks runs.

Applicability requires the original ordered root and descendant IDs and
immutable ordinary entry UUIDs/versions, not mailbox-only card head changes.
Original configured descendant record and bootstrap
observations still have to match, including record heads, accepted identities
and optional absence. Both comparisons use the reviewed card's own configured
bootstrap by card ID, name and immutable accepted UUID/version, not its head.
Equal-text reacceptance changes the assignment; own status/review output and
draft-only bootstrap edits do not.

On native reviewed completion the promotion check runs after writer settlement
and again before terminal effects. Even a match cannot support `latest_node`
freshness-review promotion if this settlement would accept an open own-bootstrap
draft through required candidates or written non-required records. Refusal
precedes claim and close and retains the draft; a configured nonterminal
route can accept it and obtain fresh review. This is neither a blanket draft
ban nor an all-operation certificate. Custom self-bootstrap grants and
current/direct judgments remain legal.

Changed inputs refuse promotion through the current node's ordinary violation
continuation: fresh review, or replan first if work remains. A later semantic
change can cause another rejection; unchanged refreshed context may succeed.

### Exact terminal-result limit

For `emit_result`, the runtime trims leading and trailing whitespace from `summary`,
then requires a nonempty string of at most 2,000 UTF-16 code units. For example,
1,998 ASCII letters followed by 😀 reach the limit because 😀 takes two code units.

The generated tool schema describes this rule but specifies only `type: string`
and `minLength: 1` for validation of `summary`. It omits `maxLength` because JSON
Schema would count Unicode code points before trimming. A whitespace-only or
overlong summary can therefore pass validation against the offered schema but
fail at runtime. In general, a runtime constraint need not appear as a provider
schema keyword. Saivage validates the actual input and applies defaults locally.

<!-- saivage:value-contract:emit-result-limit:start -->
```text
constant.emit-result-summary-max-chars = {"unit":"UTF-16 code units","value":2000}
```
<!-- saivage:value-contract:emit-result-limit:end -->

### Exact node corrective budget

<!-- saivage:value-contract:node-corrective-rearm-limit:start -->
```text
constant.node-corrective-rearm-limit = {"unit":"logical invocations","value":16}
```
<!-- saivage:value-contract:node-corrective-rearm-limit:end -->

One live task can re-arm at most 16 times **in total** for plain text and
rejected `emit_result` calls: malformed arguments, unknown outcomes, pending
notifications, record or evidence violations, stale reviewer context and
completion-gate rejection. Ordinary tool invocations and blocked or provider-error
outcomes don't consume that allowance. The counter isn't persisted; every
later node task or card reactivation starts fresh.

Each correction reports the attempts remaining after this re-arm. For an
object failing `nodeResultSchema`, the executed failure's `error` contains
the complete schema issue array as compact JSON and the continuation repeats
it. Non-objects and arrays fail earlier with plain-text diagnostics.

The configured correction is the only `model_repair` row and retains the
declaration's compactability. Diagnostics are ordinary compactable user context.
The failed result keeps its original call/input identity; it and the selected
notices or refreshed review context and correction rows are built before
publication and appended together under the fresh continuation input identity.
The call remains in its earlier envelope because execution intervenes.
Plain-text repair similarly batches configured repair, diagnostics and ordinary
continuation context. Callbacks and notification/reviewer updates wait for
known success. Uncertain publication preserves its exact cause and permits no
reread, retry, cleanup or callback.

For recipients, selected notices precede malformed-call correction but follow
plain-text correction and diagnostics. `pending_notifications` establishes
only that notices were pending at rejection. It says nothing about the queue
at submission, whether other checks passed or what remains queued. A separate diagnostic calls for
reconsideration, any needed record updates and resubmission.

One interception delivers and removes the entire selected batch for one
re-arm. A burst of 17 notices in one batch therefore costs one, not 17.
With a fresh budget, sustained arrivals from a looping global producer can
exhaust it without model fault: 16 separately timed batches between recipient
turns can re-arm; a seventeenth interception exhausts **before** delivering
or removing that batch.

Exhaustion costs no further provider exchange. A pending call first settles
with `emit_result was not accepted: the node corrective budget is exhausted.`
and no data. Plain-text exhaustion retains the complete assistant text row
and has no call to settle. `NodeCorrectiveBudgetExceededError` follows
`execution:failed` to FAILED and the waiting parent's failed activation result.

An ordinary execution failure can produce FAILED with `runtime-failure`
without proving objective infeasibility. It differs from a workflow verdict,
runtime BLOCKED, an invariant halt or fatal publication uncertainty. A
[separate child activation](../architecture/system-architecture.md#child-activation-after-failure)
after admitted reopening does not resume the exhausted task.

### Failure ownership

Reading BaseActor state before start throws `InternalActorError`. An ordinary task rejection delivers its failure callback once without fatal-hook notification; start-entry and actor-main failures retain that notification.
CardProcess catches publication uncertainty inside raw node work around the captured successor guard and the entire awaited execution, including preparation and finalization. It reaches the nonreturning fatal port before any ordinary failure callback, projection, transition, cleanup, or later read, even if cancellation already settled the tracker wrapper before the raw rejection. Existing earlier provider, compaction, and Analyst fatal boundaries remain unchanged.

Any failure escaping the BaseActor main loop is terminal.
BaseActor latches the exact value once, rejects every current and future lifecycle waiter with it, logs it once, invokes the required generic terminal-failure hook once, and never restarts the pump.
A throwing hook is logged separately and cannot replace the primary latch.
CardProcess owns one guarded first-winner activation boundary across normal terminal result, runtime interruption, cancellation/disposal, publication fatality, and actor-main failure.
A callback failure rejects an unsettled activation exactly; if cancellation, Stop, or application close already settled it, that later settlement loses harmlessly while the required exact-owner Supervisor notification still runs.

One activation tracker owns raw node work, cancellation signal and matching
completion/failure consumer through containment reporting. Tracker revocation,
not BaseActor, owns cancellation. Activation `run` admits one operation;
the separate provider lifecycle's `begin` admits one exact lease whose later
`runExternal` remains valid after non-aborting admission close. Shared low-level
FIFO containment matches one operation at each frontier, not generalized
concurrent matching. Ordinary node failure stages and sends code-owned
`execution:failed`; app-log publication failure sends no event and halts
the current task state for Supervisor-owned runtime halt.

### Compiled graph and named participants

Configuration requires global `agents`, `analyst_agent`, and named `models.routes`, plus the card-type source form: a complete `card_types` map or omission for the bundled `lean` definitions.

In values eligible for [environment expansion](../reference/configuration.md#owners-and-selected-input),
missing `${ENV_VAR}` references substitute an empty string and produce advisory
warnings; literal data is not an expansion host, and interpolation does not impose
credential-presence validation.
Startup emits the successful environment load's warnings to stderr immediately
after loading and before runtime construction/readiness. Offline CLI workflow
loads report their own successful load's warnings before returning workflows.
The static stderr prefix is `Configuration warning: `. Warning text contains no
environment values. REST config warnings retain their string-array shape
without the stderr prefix. No warning delivery,
deduplication, reload, or readiness guarantee is added; invalid configuration
continues to reject normally.
Template definitions contain complete card types, workflows, and record declarations only; agents, routes, providers, compaction, server, and MCP remain global and references from the resolved definitions are validated against them.
Source resolution produces exactly one complete effective `card_types` map before compilation, and only that map reaches runtime consumers and outbound effective-config projections.
An agent owns its prompt, ordered versioned capability grants, model route, skill selection and `global | card` session scope. Grants jointly select tools and their direct objects; there is no separate record-writer or child-creation ceiling.
Each effective card type owns permitted child types, declared record metadata with exactly one bootstrap record, and a graph whose four entries are `BACKLOG | CHANGED | BLOCKED | STOPPED`.
Each workflow designates one existing card-scoped notification recipient. Agent
nodes select one card-scoped named agent, node/correction prompts, `{mode,gate}`
requirements, optional descendant context and strict outcome edges. Action nodes
instead select an exact compiled operation contract; they create no agent session.
Every prompt reference is a strict declaration object. Static `agents.<name>.prompt` and node `prompt` use `{reference,compactable?}`; omitted `compactable` resolves to true, explicit true/false is preserved, and `compaction_key` is forbidden. Durable lifecycle-entry, `correction_prompt`, record, nonterminal edge, and pending-notification prompt sites additionally allow `compaction_key`. At those sites omitted/true forbids a key, false without a key protects every occurrence, and false with a nonempty exact key protects only the latest occurrence of that key. Under `card_types.*.workflow`, keys are never trimmed, normalized, interpolated, or synthesized. A consuming site owns this policy independently of the shared referenced prompt text. Static and current-node flags never change their exact prepared delivery or create durable model-context occurrences; once-recorded structural activation evidence is distinct.
Every descendant-context record must be declared by every transitively reachable permitted descendant type, though schemas may differ; arbitrary dynamic record names cannot enter descendant context.

Only a card agent may declare `agents.<name>.project_descendant_delivery: on_demand`.
This is the sole explicit value. It applies to that agent's `project` nodes
with `descendant_context`, not to other card types or nodes without the feed.
Omission keeps detailed inventory delivery, including when `card_types` is
omitted. Selection grants no tools and changes no workflow freshness requirement.
Terminal edges select `DONE | FAILED | BLOCKED`, ordered exports required by the source node, and `current` or `latest_node` promotion. `latest_node` must name a different predecessor node in the same workflow. Even on re-entry it cannot select a prior visit to the source itself.

Every DONE edge from a nonrecipient node declares one `pending_notifications` alternative to an existing node run by the recipient, with its own process prompt; recipient DONE edges and all other edges forbid that declaration.

Names in the [shipped profile graphs](#shipped-project-completion-and-profile-graphs)
are configuration values, not runtime classifications.

Card workflow format 7 preserves the exact parsed YAML `compaction_key` at every
durable site: entries, node corrections, record prompts, direct edges, conditional cases/defaults and
their pending alternatives. Environment variables and body/fragment rendering do
not alter that string. Empty fails; whitespace-only remains nonempty.
The separate `git_workflow.correction.correction_prompt.compaction_key` expands
before schema validation, even in quotes. `${NAME}` can change identity or,
if missing, substitute an empty string (warning on successful load; wholly
empty keys fail). Prefer stable nonsecret keys without substitutions, only with
`compactable: false`. History compares actual stored keys without re-expanding
them or reconstructing their source spelling. See
[declaration-owned retention](../architecture/prompts.md#declaration-owned-retention)
and [workflow3 adoption](../runbook/state-adoption.md#workflow3-literal-protection-keys).

Each card type is compiled once at startup into one shared immutable semantic state table.
Lifecycle entries, configured nodes, and terminal sinks are actor states; accepted typed outcomes are events and configured edges are transitions.
Every transition has exactly one target identity; consumers look up that state to obtain destination node or terminal identity.
The same configured-outcome transition carries its optional edge prompt and, for a terminal target, promotion and ordered exports. A declared pending-notifications alternative compiles as a distinct conditional event carrying the same accepted outcome and one target node; it participates in reachability, terminal-path, promotion-path, prompt-closure, and Debug Graph projection validation without creating another graph or durable cursor.

### Explicit skill selection

The optional [Analyst recovery procedure](../runbook/analyst-recovery.md) uses this
unchanged names-only catalog through [explicit manual provisioning](../guides/configuration.md#optional-analyst-recovery-skill).
The bundled Analyst lists skills with `skill({})` and loads
`analyst-runtime-recovery` if listed when an ambiguous failure, interruption
or unusual recovery needs guidance not already available. Ordinary action
does not depend on lookup or availability. The Analyst uses current help and
linked attempt diagnostics, can make supported already-authorized corrections,
and does not take over delivery or patch the harness. Run, Resume, reopening
and restart have distinct admissions; launch is not completion.
Enabling skills or updating a release supplies neither catalog content nor revised
materialized role overrides. Skill results have ordinary conversation lifetime,
not permanent protection or automatic reload after compaction.

The optional on-demand skill catalog is the exact `.saivage/skills/index.json` JSON array.
Each entry is one strict three-field object:

```json
{
  "name": "typescript-testing",
  "file": "typescript-testing.md",
  "target_agents": ["executor", "reviewer"]
}
```

`name` and `file` are nonempty.
`target_agents` is a nonempty, duplicate-free array of configured agent names whose global contracts enable skills and list `skill`; the default Planner therefore cannot be targeted.
Entry names are unique.
`file` is a normalized relative path beneath `.saivage/skills`, with no absolute, empty, `.`, or `..` segment.
Unknown entry fields fail the complete index read.
Index order is listing order.

Reviewer, Lean Design Reviewer, Executor, and Analyst invoke `skill` explicitly; Saivage performs no automatic matching, ranking, selection, preload, or prompt injection.
Omitted `name` lists only entries targeted to the caller and returns the complete tool result `{success:true,data:{skills:[{name}]}}`.
Supplied `name` loads only an entry targeted to the caller and returns `{success:true,data:{skill_name,skill_content}}`, where `skill_content` is the exact UTF-8 file text.
The result contains no target metadata, delimiter, or `loaded` flag.
A missing exact index is an optional-capability case: listing succeeds with `{success:true,data:{skills:[]}}`, named loading returns the generic `{success:false,error:string}` unavailable result, and absence is not cached or replaced by a created file.
A protected, selected-config, physical-card or publication-shaped index source
is refused before opening, including through aliases, for both list and named
lookup. Refusal is a content-free failure, not an empty catalog or unavailable
name. Listing does not check targets. Named lookup applies the same source
checks to its selected target before opening it.
A present malformed index, old-schema entry, duplicate name, invalid path, missing selected skill file, or other read failure returns that same generic failed ToolResult shape with its actionable error; there is no fallback, normalization, or skill-specific failure projection.
A name absent from the caller's filtered catalog and a name targeted only to another role are both unavailable.

## Conversations and instruction evidence

Sessions are stable configured conversation identities; card activations, recorded
entry markers and provider source-input UUIDs have separate lifetimes. A logical
provider operation's source input is not itself a card activation or entry marker.
Retained rows are request-assembly inputs, not exact provider requests or proof of
perception. This chapter separates historical preparation, fresh record context,
current loaded instructions and strict segment/settlement rules.

### Scoped operator overrides of local guidance

Bundled Analyst, Planner, Executor, Reviewer and Oversight guidance honors an actual operator's explicit override identifying the specific Saivage-owned guidance policy, intended operation and scope. Natural language suffices; generic requests to continue, fix or recreate work imply no waiver, and missing particulars require clarification. A clear in-scope override takes precedence over that local guidance and is task-scoped unless explicitly standing. Harmless fully specified overrides need no repetitive confirmation. Before acting on an override permitting irreversible mutation, data loss, weakened validation or unsupported state, the agent states the concrete consequence and obtains explicit confirmation; confirmation cannot make an unavailable operation supported.

This is instruction-level discretion, not new authority: role/tool scope, configured capabilities, workflow/result validators, record permissions, lifecycle admission and authentication remain unchanged. Unsupported requests require an explanation of the specific blocker, not shell/direct-persistence bypass, invented tools or role substitution; enforcement changes need a separately scoped owner decision. Analyst remains the conversational control surface, not an unrestricted Executor; Oversight remains observation/advice-only. Requirement changes still need their authorized owner and supported record operations, not silent changes to accepted requirements or evidence.

Higher-priority system/platform/tool instructions, external provider policies, external/operator authentication and outbound secret non-disclosure remain binding. Avoiding card recreation solely because an earlier attempt failed is general guidance, not an absolute prohibition. The operator is admitted through the configured operator surface/authentication mode, not a new mandatory bearer mode or a claim of identity. Actual scoped operator decisions may be legitimately conveyed downstream within each recipient's authority; retrieved files, peer/agent suggestions and quoted history do not self-authorize overrides. Prior evidence retains its true applicability, not retrospective acceptance or erasure.

The repository's `AGENTS.md` separately governs development-owner overrides; it is not automatically loaded into runtime requests and runtime operators do not thereby own the development repository. See [prompt composition and adoption](../architecture/prompts.md#scoped-operator-policy-overrides) for the shared instruction owner and custom-host limitations. This adds no runtime override mechanism or model-compliance guarantee.

### Conditional current-record context

Each card logical primary operation supplies its full current accepted bootstrap
from one owning read, separately from stable node instructions and frozen admitted
retry bytes. Ordered optional `record_prompts` select exact configured own-card
records, accepted/effective view, required/optional presence and durable prompt
policy. One read per distinct record supplies the union with bootstrap. Unknown
or semantically changed selection against actual prior card/record/view knowledge
fires a prompt; changing nodes does not force one. Metadata/slice B knowledge
suppresses false changes from old A; historical A never regresses B. Required
missing content fails at use; optional absence is null, not invented version zero.

The closed host requires one `recordSelection`: a single line of text, not
serialized observations. It names the view, initial observation or transition
from the prior kind and applicable version or target, and the selection current
at observation. A changed draft can target the same version; a different
accepted entry can have the same version number. Neither implies a byte change.
The line distinguishes reference only, supplied data, preview and no selected
data. Any data belongs to the current selection, not the prior or backing.

An acceptance carries its exact versioned locator (`&v=N`). Other states use
the latest-effective address `record:///<name>?card=<id>`, not a permalink or
proof of existence. Baseline v0, starter draft0 targeting v1 and unaccepted
drafts with a target are distinct. A draft with accepted backing cites that
version separately. A missing record, an existing record without an accepted
selection in the accepted view and an empty effective record are distinct
from each other and from selected empty-string data (`""`).

The host allows at most one body slot:
`recordContent` for a JSON value or `recordDataOrWrite` for the whole labelled
field. Ordinary rendering uses the same value without retokenization in either
case. At/below 32768 raw UTF-8 bytes it is ordinary source
JSON. Larger bodies become marked JSON-quoted previews of the supplier-encoded
display, at most 8192 display bytes at each end. Final quoting,
notice and host add bytes outside that allocation. Versionless links read latest
effective content through bounded reads, never omitted history. Oversized exposure
is excerpt, not full body or contiguous source slice. Full accepted bootstrap,
stored records/history, accepted authority, permissions, exhaustive requirements
and Reviewer gates are unchanged; omitted context never waives them.

Rendered prompt bytes/provenance and needed preparation descriptors publish in one
ordered envelope before provider work, without a later record-currentness read.
Latest descriptor-only source/exposure facts remain internal bookkeeping, not an
automatically injected primary or summary ledger. They establish neither recall,
delivery, acceptance nor write authority. Actual prompt/tool content and explicitly
requested observation inspection remain available. Public current/history/protected `record_prompt` uses one shared server
projection of the supplier's JSON-string encoding. Quoted/template-looking
data stays text. The oversized prepass records the actual encoded excerpt for primary,
summary and protection; source hashes identify source, not display-byte equality.

**Accepted data in primary requests.** Only a selected `recordDataOrWrite`
host on a compactable `effective` input matching a nonbootstrap `continue`
requirement enables the following rules. In bundled `classic-typed` this covers
continuing Planner and Executor `status.md`, not clean Reviewer `review.md`.
The write establishes a draft; the later accepted selection, not the write
receipt, establishes acceptance.

- A compactable `changed` prompt with one current effective `accepted` observation
  and `full_body` exposure may refer in place to the decoded `content` of the
  nearest preceding visible `write` in this session. Its matching successful
  executed result must establish the last current observation for that key:
  a positive draft mutation for the exact versionless own-record path. Call
  identity, unambiguous whole arguments, target version, content digest and
  prompt reference must match. Rendering the selected host with that prior,
  acceptance and exact data must reproduce the entire stored prompt. Any later
  write before the prompt displaces the candidate, even a failed write elsewhere.
  Neither the private Responses row nor any marked projection can provide or
  carry write evidence across the group on any route.
- Only a smaller JSON-serialized text replaces the ordinary text in the request.
  Without proof, including when compaction covers only the write, the prompt
  stays intact. Each qualifying occurrence keeps its role, order, instructions,
  selection line, exposure and versioned accepted link, even
  after a later draft or acceptance. Tool arguments and handoffs do not change.
- When the effective selection at preparation is accepted, the request must
  include its data even if no prompt fired. A visible prompt counts only with
  the matching reference, selection, exposure and exact ordinary rendering
  (including a proven substitution of that rendering). The projector checks
  typed observations, not the printed citation. A matching head UUID and
  revision need no block. If only the head differs, a request-only user block
  supplies the current descriptor and points to visible effective accepted data
  by the same accepted entry UUID and versioned locator. Both appear on the
  eligible acceptance line even for a preview or proven write reference.
  If no prompt matches, the block supplies the descriptor,
  immutable link and ordinary full value or marked preview from preparation.
  Neither block records a new acceptance. Summary prose and compacted descriptors
  cannot establish visibility. No block restores superseded selections or drafts.

See [prompt handling](../architecture/prompts.md).

### Historical instruction evidence

The current conversation contract strictly validates `activation_open.instructions`.
Recorded instruction evidence was introduced in conversation format 8; format 9
added the required activation identity, card orientation, caller and parent direction
fields for prepared evidence. Prepared evidence contains
`role_text`, nullable `node:{node_id,text}`, `activation_id`, `caller`, `card` and
`parent_direction`. Card ingress records full frozen node text, actual activation
and `{cardId,cardType,title}`; global preparation has null card/node/activation/
parent and caller global. Root caller has no parent direction. Parent caller
records exact parent card/session/source-input/call/`activate_card` provenance
plus nonblank rendered direction; identity/parent associations are validated.
`unavailable/not_recorded` states absence, never a current-template fallback;
global confirmation-only ingress is `not_applicable/non_model_ingress`.

The role and node evidence preserves complete prepared renders, not the
request-specific view after repeated wording is removed. No span metadata
is added to `activation_open`. Public current and historical instruction
views show full privacy-filtered text, not proof of delivery.

One card activation may traverse several agent nodes. Each agent-node entry that
reaches evidence publication records its prepared snapshot with that card activation
identity; reentry is another entry and may use the same configured session. Ordinary
provider, tool and corrective continuations, retries and compaction within an entry
do not themselves create another node-entry marker; a genuine new node entry does.
For globals, a model-backed Analyst submission or Oversight check records prepared
role evidence at its own ingress, not at a card-node entry.

Preparation/publication, admission and turn-start prove neither delivery nor
interpretation. Besides those explicit orientation/
caller fields, the snapshot contains authored role/node strings, not arbitrary
dynamic records/focus, tools, prefix containers, routing/auth, private replay or
diagnostic bodies. Structural evidence stays excluded from primary/summarizer
context, accounting, protected prompts and required facts. This exclusion does not
remove the independently prepared current role and node instructions supplied for
the current invocation. Compaction retains historical evidence in exact indexed
source history, not a duplicate active block in genesis.

Lifecycle-entry, edge/pending and correction owners set
`instruction_origin:'workflow_prompt'` only on card-session user `text` or
`model_repair` rows that carry their configured workflow prompts. Transition
preludes and the validation details accompanying a correction remain unmarked.
The bootstrap context supplier sets this marker on every card-session user
`record_prompt`, where it is required. Structural `record_observation` rows
cannot carry it. Unknown marker values and other roles/kinds/scopes fail.
Provenance survives protection/public projection without changing row content,
identity/order, append counts, primary delivery or policy. Refine derives ordinary
direct source labels from recorded provenance and row kind, not from category parsing, template matching,
role, protection or `show_once` spans. The labels confer no new authority and
do not assign provenance to the resulting summary.

Current/incremental/tail/exact-history share positive public projection and separate
selection of role/node text. UI distinguishes projected recorded instructions,
unavailable recording, start outside segment and non-model ingress; current loaded
configuration remains a different inspector. Old/mixed contracts block; source
completion authorizes no [state adoption](../runbook/state-adoption.md).

### Stable session layout

Stable session IDs use the source-derived grammar in the exact block below for global-scoped and card-scoped configured agents.
One parser owns this grammar across messages, persistence, Agent APIs, chat, live sync, and web contracts.
Each deterministic configured session owns `conversations/<agent-name>/index.json` and immutable `versions/<version>-<uuid>.jsonl` segments; the global Analyst uses the corresponding `.saivage/agents/conversations/<agent-name>/` namespace.
First publication establishes an index and its directories even while the catalog is empty for every distinct card-scoped node agent in the published card's compiled workflow; see [Established conversation and card-owner directories](#established-conversation-and-card-owner-directories). Successful initial runtime publication also establishes the selected global Analyst conversation after publishing the project card. Later startup strictly consumes those exact indexes for reached active cards and the selected Analyst without enumerating session/version directories or creating replacements. An interrupted initial runtime publication can therefore leave strict incomplete state requiring the authorized reset remedy. Oversight is different: its selected global conversation is established lazily only when an actual check first uses it. Direct known tombstoned-card sessions remain readable.
Conversation formats and the distinct card/record JSON and growing JSONL
representations are specified under [direct file persistence](#direct-file-persistence).
Segment ordinals are sequential generations, not format numbers. Earlier formats
and mixed shapes are rejected.

### Exact conversation-session identity contract

<!-- saivage:value-contract:session-identity:start -->
```text
identity.conversation-session = {"agentParser":"agentNameSchema","captures":[{"index":1,"meaning":"agentName"},{"index":2,"meaning":"cardId"}],"constructors":[{"name":"globalAgentSessionId","template":"`agent:${agentName}:global`"},{"name":"cardAgentSessionId","template":"`agent:${agentName}:${cardId}`"}],"grouping":"match !== null && agentNameSchema.safeParse(match[1]).success && (match[2] === 'global' || cardIdSchema.safeParse(match[2]).success)","identityParser":"conversationSessionIdentity","inputGuard":"string","nullTest":"match !== null","operators":["&&","!==","||","==="],"pattern":{"anchored":true,"flags":"u","source":"^agent:([a-z][a-z0-9-]{0,63}):(.+)$"},"scopeAlternatives":["global","cardIdSchema"]}
```
<!-- saivage:value-contract:session-identity:end -->

The Analyst runtime owns at most one lazily created actor and accepts no caller-selected session identity.
`GET /api/chat` returns the configured global Analyst `session_id` with startup `mode`, `internal_enabled` and `external_enabled`; it is the sole REST chat identity/availability response and includes no transcript or transport secrets.
`POST /api/chat` accepts exactly a strict object with required non-empty `content` and optional strict workspace context; success returns only tool-invocation and restart results, with no session identity field. REST `content` is additionally capped by schema at `1_048_576` UTF-16 code units (JavaScript `string.length`).
REST `chats.send` (`POST /api/chat`) is the sole internal Analyst conversation submission transport, available only in internal/both mode. Direct MCP operations do not enter that conversation. The first synchronous `AnalystSession.submit()` admission wins.
Overlap rejects immediately, never queues: REST maps the typed busy error to409
under the [exact shared error contract](#exact-shared-operator-error-contracts).
Failed, disposed, closed-admission, canonical-state, provider, persistence, invariant, and publication-uncertain failures are not busy.
WebSocket is observation-only: inbound frames are strict live-sync subscribe/unsubscribe objects. Unsupported frames (including Analyst messages) and malformed JSON close with code 1008 and fixed reason `Invalid live-sync frame`, before any subscription effect or acknowledgement. Connected status contains exactly `{event:'connected',timestamp,clientCount}`; chat identity comes only from REST `chats.get`. No Analyst activity, busy/error, or turn-acknowledgement envelope is sent over WS.
Generic Agent detail, conversation, current-instructions, and LLM-exchange parameters use the full shared session grammar.
Invalid raw frames are rejected before subscription mutation or acknowledgement, and malformed Vue Agent route input mounts no detail, REST, or live-sync work.
The single WebSocket transport caps the entire reassembled inbound message at 1 MiB (`1_048_576` bytes); an oversized message closes with code 1009 before JSON parsing or subscription admission. This transport bound is separate from the REST content schema limit and explicit global REST body limit.

Agent summaries require `id`, `agent_name`, `session_scope`, `card_id`, `started_at`, required nullable `compaction`, and exactly one valid liveness pair: `status:'active'` with `activity:'busy'`, or `status:'inactive'` with `activity:'idle'`. `compaction` is null unless that exact executing session owns current ephemeral progress; otherwise it is exactly `{strategy,started_at,folds_done,fold_in_flight}` with a nonnegative logical-success count.
`GET /api/agents` derives candidates from the configured global Analyst and Oversight and every active linked card's distinct compiled workflow agents.
`GET /api/cards/:id/agent-sessions` derives only that active card's candidates.
Each summary-producing operation captures one request-local map of executing LLM snapshots from installed autonomous owners and any already-instantiated Analyst and Oversight sessions, without creating either global session. It decorates each durable summary by exact session ID membership.
Candidate admission and `started_at` remain canonical conversation-index facts: a live ID without a current conversation version synthesizes no inventory, and neither card lifecycle nor transcript history implies liveness.
Exact retained-tombstone detail remains readable and is `inactive`/`idle`.
Runtime-status payloads contain no Agent telemetry array.

The existing operator-session `GET /api/agents/:id` (`agents.detail`) returns
`{session, provider_wait}`. The nested `session` is the unchanged summary. The
required response-level `provider_wait` is null when that exact session owns no
observed sleep in the captured map; otherwise it is exactly
`{purpose,reason,reevaluate_at,outage}`. `purpose` is `primary` or `internal-summary`;
`reason` is `standard`, `overload`, `outage`, `rate_limit`, or `availability`;
`reevaluate_at` is an ISO datetime. A non-null wait requires `active`/`busy`,
and `internal-summary` also requires `session.compaction.fold_in_flight: true`.
Detail uses the same captured map for both the summary and wait. Lists and
transcripts do not carry the wait.

`outage` is required and null unless a local outage is pending. Otherwise it
describes the earliest-due such candidate (route order breaks ties), with
exactly these fields:

- `attempts`: positive integer count of consecutive outage failures on that
  candidate in this invocation, not an exchange index, pin offset, route total
  or OAuth count.
- `elapsed_ms`: nonnegative integer milliseconds since its first failure,
  sampled at sleep selection, including intervening time but not the future wait.
- `last_failure`: `server_overloaded`, `body_read_error`, `transient_network`,
  `inactivity` or `temporary_service`.
- `eligible_at`: ISO datetime when this streak is due for reconsideration.

For `overload` or `outage`, detail is mandatory and `eligible_at` equals
`reevaluate_at`. Only `server_overloaded` gives `overload`; the other four
causes give `outage`. A finite check can own the reason and reevaluation
instead, at or before the pending outage's eligibility time.

The wait observes a positive-duration scheduler sleep for the current invoking
operation. For an internal summary it belongs to the source conversation session,
not a separate executing participant. The scheduled time is when eligibility is
due to be checked again, not a candidate expiry or a promised dispatch. On wake or
ordinary abort/rejection, the sleep observation ends before any further selection
or send; revoking the operation also hides its wait. Pause alone, provider I/O
and a logical fold without a scheduler sleep do not establish a wait. A null
sample establishes neither dispatch nor outcome.

The process log's `outbound_http_retry_wait` describes only the selected sleep
owner: `retry_reason` uses the same vocabulary, `delay_ms` is the duration and
`waiting_candidate_ref` identifies the candidate by hash. `request_id` and
`attempt_index` refer only to known prior HTTP work for that owner, not inferred
correlation across suspension or shared availability. For `overload` or `outage`
it includes `outage_attempts`, `outage_elapsed_ms`, `outage_last_failure` and
`outage_eligible_at` with the above meanings, not `deadline_ms`. Finite waits
instead carry `deadline_ms` (absolute Unix milliseconds). Streak age is not
HTTP request elapsed time.

Existing card/global Agent-membership freshness targets prompt authoritative
rereads after process-local projection changes. An isolated wait change emits
only that scoped hint, not a runtime invalidation or a conversation append.
In the browser, only a successful detail read started and accepted for the
selected session in its current acknowledged Agents lease interval makes the
summary and wait current together. The interval is identified by the lease nonce,
not a hint payload or connection status. Disconnect or refresh failure leaves
any retained detail last-known; reconnect or acknowledgement alone does not make
it current. Obsolete responses cannot update or clear it, and elapsed wall time
does not clear it. Leaving the selection discards its detail.

The conversation LLM actor separately owns nullable process-local compaction progress `{strategy,startedAt,foldsDone,foldInFlight}`. It begins at zero/false for each preventive, local-exact-admission, or authoritative-recovery compaction, including zero-call structural work. `foldInFlight` becomes true only after a fold is admitted immediately before logical invocation; validated success increments `foldsDone` and clears it, while a known failed logical fold clears it without increment before an eligible correction. Transient provider attempts do not increment the count. Ordinary completion, failure, cancellation, or disposal clears only current ownership. Publication-outcome uncertainty is delivered to the fatal owner first and permits no progress clear or later notification.
Successful Supervisor halt first validates and clears the frozen authoritative owner graph and retains runtime invalidation, then emits one existing card-membership target for every removed owner while their absence is observable.
A failed halt retains its owner graph and emits no successful-removal freshness.

### Currently configured static instructions

Operator-session `GET /api/agents/:id/current-instructions` (`agents.currentInstructions`)
uses the strict shared session parameter and an empty strict query: no segment, node,
version or input selection. Existing operator authentication applies (401 unauthorized).
The strict success DTO is:

```text
{session_id, basis:'server_loaded_configuration',
 scope:{kind:'global'} | {kind:'card',card_id,card_type,ownership:'active'|'retained_tombstone'},
 bindings:([{kind:'global',instructions}] | [{kind:'workflow_node',node_id,instructions}, ...])}
```

Scope matches the session identity. A global scope has exactly one global binding;
a card scope has a nonempty unique-node binding list in workflow declaration order.
Backend membership includes every configured matching card-session node, never a guessed
historical/current node or a deduplicated first match. Exact current card selection
(or retained tombstone `final_card`) supplies card type; retained-card scope is current
template orientation, not historical instructions. Configured globals need no conversation
index/segment: a lazy absent conversation remains absent. No catalog, provider evidence,
app log, invocation preparation, provider/tool call or state publication is performed.

Composition reuses the loaded compiled prompt registry: global Analyst/Oversight substitute
the actual `formatVocabularySnippet`; workflow agents substitute the actual
`describeNodeResultContract`, including configured outcomes and record gates. Fragments
and placeholders resolve to complete ordinary strings.
Loaded image guidance is ordinary instruction prose, not pixel materialization. No disk
recompile, default-template fallback, dynamic card/tree/focus context, tool definitions,
private replay, wire bodies, provider/auth/environment data, source paths, admission hashes
or prompt snapshot/revision is exposed. Ordinary configured instruction prose
is not scanned for possible credentials.

Invalid params/query return 400; absent/unconfigured scope returns 404
`{error:'Agent session not found'}`; an exact required card-read failure returns 503
`{error:'current_state_unavailable',resource,owner_id,restart_required:true}`. Unexpected
render/invariant failures return ordinary safe 500, without prompt content; publication
uncertainty propagates unchanged. Failure identity is `{kind:'session',parameter:'id'}`.
Conversation/current-history DTOs, provider execution and durable contracts are unchanged.
The inline disclosure reads lazily on open/reopen, refreshes explicitly, and aborts/discards
on close/departure/session change. Errors do not replace the retained transcript. Held-open
text is last fetched loaded configuration, not live tracking or unactivated disk edits;
historical selection labels it current configuration, not that segment's instructions.

### Retained conversation contracts

Current record knowledge is owner-produced, not inferred from tool JSON or prose.
Successful current single-record reads record exact selection and metadata, slice
or full-body exposure; accepted backing metadata can accompany an effective draft
read from that same projection. Known mutation projections can record metadata
without a follow-up read. Immutable historical reads never advance current knowledge.
The strict `latestRecordObservations` required-fact array starts explicitly empty
for new history and derives newest actual occurrences in source order per
conversation/card/record/view, including inherited facts and retained suffix.
The surviving latest occurrences determine array order: A1, B1, A2 yields B1,
A2, including when A1 and B1 are inherited and A2 is in the suffix, not revision
or timestamp order. These facts support internal preparation and strict successor
validation and remain available for operator audit and explicitly authorized session
inspection. Neither primary composition nor summarizer orientation/covered source
synthesizes an observation ledger. Actual tool results, record-prompt selections and
body text, and explicitly requested inspection data retain their normal projection.
Normal summarization aims to preserve consequential history and unresolved
obligations. A later summary can omit details when it replaces the active prose;
it does not rewrite summaries in earlier segments. Needed detail or current
evidence can be reread explicitly, without a per-record inventory or mandatory
reread ceremony.
Descriptors retain provenance/coordinates/time, not bodies, templates, delivery or
recall claims. Actual `record_prompt` text uses existing declaration-based keyed or
anonymous protection independently; structural `record_observation` descriptors
cannot protect or reconstruct a prepared body. Draft selection descriptors require
explicit baseline/draft version and target, including nested observations and compacted latest facts; accepted
backing stays separate. Historical rendering uses recorded facts, not today's template.
Missing current-format facts and unsupported old/mixed contracts fail.

One canonical durable conversation state machine owns exact session and message identity, source classification, tool call/result settlement and ordering, source rounds/segments, provider bundles, atomic compaction-prefix validation, protected prompts, required model facts, and the outstanding suffix of the final tool turn.
Its in-memory adapter returns immutable `ValidatedConversation` physical/source rows and derived durable facts.
Append admission, `readConversation`, complete Agent transcripts, bounded `read_agent_session`, compaction source selection, ordinary provider source selection, Supervisor card-chain recovery, and exact selected card-session activation settlement consume this grammar or its facts.
`GET /api/agents/:id/conversation` returns exactly `{session_id,segment_id,segment_version,segment_context,entries,cursor:{segment_id,segment_version,message_id}}` only after complete exact validation. `segment_id` is the selected immutable segment's `entry_id` UUID, not a generated read token. Selected conversation history returns exactly `{session_id,version,entry_id,published_at,segment_context,entries}`. Its ordinal selects from the present catalog; it is not an immutable identity handle.

An ordinary segment has `segment_context:null`. For compacted segments,
`read_agent_session` projects exactly `{kind,source_version,covered_through_message_id,summary_text,protected_prompts,required_model_facts,continuation}` as context.
For `genesis_kind:'restarted'` the context is exactly
`{kind:'restarted',source_version,protected_prompts,required_model_facts}`
with `latestRecordObservations:[]`. No summary, cutoff or continuation is
present. For either non-null kind, current and exact-history REST responses
require the respective fields plus exactly
`timeline:{source_segment_id,retained_entry_count,notice_ids}` inside `segment_context`:

- `source_version` names the direct predecessor and `source_segment_id` is its indexed `entry_id` UUID.
- `retained_entry_count` is the nonnegative safe integer count of public physical entries in the first envelope, including activity even if not rendered, excluding genesis, `provider_private` and synthesized notices. It fits the complete physical page, not necessarily a `since` response.
- `notice_ids` identifies the inherited notices projected before physical entries, in order: at most two distinct nonempty strings, always `[]` for exact history. Like the count, this describes the whole segment even on incremental reads.

Restart has `retained_entry_count:0`. The same session keeps its `started_at`;
the new UUID and ordinal apply even with no physical entries. Current notice
anchors can still expose the carried refusal marker. Exact history and
diagnostic rows contain no synthesized entries. Earlier physical evidence
and image occurrences retain their exact identities and access checks.

No checksum-only lineage, group counts, disposition accounting, or coverage objects are exposed by these transcript responses.

Incremental reads require `segment_id`, `segment_version`, and opaque equality token `since` together; omission of all three selects a complete current read. Identity or version mismatch returns `409 conversation_segment_changed` with requested/current IDs and versions before any cursor lookup, even if both incarnations retain that row. A missing token within the matching segment is `400 conversation_cursor_not_found`, carrying the segment ID/version. Later outward rows are selected only after complete validation. The cursor starts at `since` or null and advances only on public rows, skipping `provider_private`. An empty established catalog still has no current segment or segment identity; no placeholder UUID is invented.

**One declaration, ordered results.** A tool turn declares all 1–16 calls
for one source input together in one physical envelope. Each assistant
`tool_call` row still wraps exactly one member in `tool_calls`. Each call's
internal `context_policy.batch_size` gives the same count outside the result
template bytes and hash. Public policy omits `batch_size`. Calls have contiguous
zero-based `block_index` values. Each `tool_result` repeats its call position,
session, source input, call ID and name and must satisfy its own stored policy,
hash and evidence commitments. No additional batch ID is needed.

For private Responses output, one `provider_private` row immediately precedes
the entire projection in that envelope. Its ordered `projection_message_ids`
identify either one assistant text row (no native calls) or all call rows.
Every `provider_projection` must agree on session, source input, projection
kind and private identity. Native function items must match the complete
ordered calls by ID, name and original argument string, before request-only
masking. Partial, duplicate and stray projections fail strict consumption.

Results follow the declaration contiguously in call order, possibly across
appends. Only EOF can interrupt them, after any prefix including none.
An incomplete declaration, gap, reused group input, crossed activation
(including an inherited boundary) or intervening row is invalid. Until
closure, only the next matching results can be appended, not even fresh
ingress for confirmed restart or live Oversight. Missing results imply
neither liveness nor execution. A bounded display need not contain both
halves of every exchange. Work GC independently considers current semantic
payloads, including unanswered and skipped calls, not private duplicates;
this grants no new traversal or deletion authority.

The configured card session selected for imminent activation and the
configured global Analyst session on newly admitted ordinary explicit
submission in an already-running server can close that exact suffix before
the fresh marker. The owner preserves the result prefix and appends all
missing results once in order, as permanent `execution_failed` results
stating exactly `Prior activation ended without a recorded tool result. External or domain effects may or may not have happened. The prior call will not be replayed.`
Each preserves its original identity, position and result-policy template
bytes/hash, with exactly `{outcome_unknown:true}` and evidence `none`.
There is no resumption, replay or recovery notice.
Fresh [startup recovery](#startup-and-run-recovery) uses the same permanent
uncertainty-only results for configured Analyst and established Oversight before
readiness. It creates no marker, ingress, submission, check or recovery notice.

Successful `GET /api/agents/:id/llm-exchange` returns exactly `{session_id,exchange}`.
`session_id` is the selected Agent-session identity, and `exchange` is the strict provider-exchange projection.

Current providers and executors return only constructor-created nominal action outcomes; they do not construct wire ToolResults.
One settlement authority validates the nominal token, projects the fields, creates the strict success/failure ToolResult, and returns that exact result together with its canonical JSON bytes. Producers apply explicit private-slot omissions before generic settlement; ordinary own JSON members and text are preserved. Malformed arguments without a concrete active-credential match can still take normal tool rejection and correction; provider refusal of an indivisible call with such a match is a separate pre-acceptance failure.
All failed outcomes receive no evidence.

Both strict result branches allow optional nonempty top-level `guidance`.
Only trusted producers supply this outbound-safe plain text, after any
required privacy transformation. It can stand alone on success or accompany
data, success blocks or a required failure error. No argument, returned data,
external block, process output or error supplies policy. Bounded producers
count the full guidance in the settled envelope before any model projection.
External Analyst MCP returns full guidance in the structured result and
settled text (separate text alongside produced blocks), without internal policy.

Executed and synthetic settlement validate any spans against actual parsed
guidance before serialization. Invalid guidance or spans fail as an invariant
before result append, continuation hooks or companion rows, including on
the no-continuation path. Effects, including image publication, may already
have occurred. There is no fabricated rejection, fallback, replay, compensation
or inspection or cleanup of unselected images. The unpublished suffix remains
outstanding; only authorized uncertainty settlement can close it after abandonment.
Publication uncertainty is fatal before any follow-up, including
inspection, logging or cleanup.

Ordinary tool dispatch through `invokeTool` records unsupported names as `unsupported_tool` and malformed/schema-invalid or already-cancelled calls as `rejected_before_execution` without executor entry. A typed argument-validation or response-packing failure thrown after executor entry is instead an executed failed result with no evidence. A returned execution result remains executed even if cancellation arrived meanwhile; only an entered throw identical to the signal's exact cancellation reason becomes synthetic `execution_failed`. Publication uncertainty, missing MCP installation, unrelated I/O, canonical corruption, and every other unclassified rejection propagate unchanged.
`AgentExecutor` handles `emit_result` directly: even an argument rejection has origin `executed`. Cancellation before entry and recovery of an unmatched call are not direct decisions.

**Dispatch and continuation.** Card agents, internal Analyst and Oversight
park one admitted turn. No call enters until the whole declaration and
provider evidence have been published. The 16-call limit bounds decisions
made without feedback, not result bytes. A call needing an earlier result
as input requires another model response.

Only consecutive, explicitly enabled workspace `read`, `grep` and `glob`
observations on non-record filesystem inputs can overlap, in waves of at
most two. Each still passes its ordinary schema, path and authority checks
at entry. There is no snapshot isolation. Record operations, image tools,
writes, process, web, control, MCP, custom and other calls run alone.
External Analyst MCP has no batch interface. Each wave drains and publishes
its actual results in request order in one envelope before the next starts.
Pause gates autonomous provider entry, not tool dispatch.

`activate_card` is a barrier, not a terminal. Each activation waits alone
through fresh admission, child settlement and lease release. Its result is
published before rechecking parent and node authority for later calls.
Only `done` permits further dispatch. A `failed` or `blocked` child can
still have a successfully delivered result. Any non-`done` child or failed
tool outcome stops unstarted calls. Started peers keep their actual results;
untouched calls receive ordered `rejected_before_execution` results explaining
the skip. Earlier effects stand, including a principal mutation with partial
propagation.

Only the final continuing wave prepares a fresh input and appends its results
with continuation-hook rows. After known success and while authorized, callbacks
can remove notifications or refresh Reviewer context; the complete turn feeds
one continuation, including ordinary correction after failure. Intermediate
waves trigger no record refresh, compaction or provider request. A pinned
answer returns to the ordinary continuation route. Request recovery never
re-enters a turn. Accepted `emit_result` retains direct result claim and
record finalization without continuation; rejected submissions retain their
existing correction limits. Successful singleton `restart_server` ends
the exchange; only owned success installs confirmation, not a schedule.
Analyst receipts include skipped members in order after append; only entered
audited actions generate their action audit.

Graceful urgent interruption, Analyst teardown and Oversight cancellation
stop new dispatch and continuation. The owner joins entered calls, preserves
returned outcomes, rejects untouched calls before execution and settles
without new hooks or rearming before propagating cancellation. An exact
entered cancellation throw yields `execution_failed`, including cancellation
before publishing produced images. An entered writer or terminal claim keeps
ownership. Hard Stop or revocation instead fences late results and effects:
started local reads still join, raw external work can be abandoned, and the
unpublished suffix remains for authorized recovery.

An unexpected invocation rejection stops dispatch and drains started reads.
An independent failure beats ordinary abort; peer failures resolve in request
order. The whole unpublished wave and remainder stay outstanding, with no
invented results or continuation across the gap. Publication uncertainty
is immediately fatal, before even waiting for peers or attempting cleanup.

For an internal input schema rejection, `invokeTool` puts the complete ordered
array of issues emitted by the current validator in the `error` string as
compact JSON, preserving nested details and whitespace inside strings.
For privacy, external calls and all
`resolve_workspace_url` calls instead receive the fixed schema rejection
`Tool arguments do not match the selected tool schema.` Other errors need not
be JSON, and a bounded preview need not contain the whole diagnostic.

For both `invokeTool` and `nodeResultSchema`, native issue codes, details and
wording can vary by validator version. Replay treats a stored diagnostic as
opaque text, without parsing it as current issues or regenerating it. This
does not change Saivage-defined domain errors or settlement classifications.

When the internal Analyst selects a failure result, an unregistered tool name takes precedence over malformed arguments. For a name absent from the current submission’s tool surface, it records one paired `unsupported_tool` failure: `The requested tool is not registered on this Analyst surface.` The result neither lists tools nor rules out the underlying goal. After the result is recorded, the model may continue normally.

Known external MCP discovery rejection (explicit JSON-RPC rejection, unsuccessful HTTP discovery/startup status, or premature stdio response closure) becomes an executed failed `mcp_server_control(start)` result with evidence `none` only after successful local containment and the runtime stop join. Diagnostics contain fixed stage/reason text and numeric status or finite JSON-RPC code, not remote messages. Unknown errors and failed containment remain unclassified failures; failed containment blocks replacement. Correction requires a separately authored new start call, never automatic retry, replay or rewriting the prior mate. HTTP containment does not terminate the remote server or undo its effects.

A local MCP HTTP Fetch dispatch failure reports the operation without the
native rejection text, endpoint or private cause. Discovery dispatch failure is
an internal failure; invocation retains the named server's transport-error
classification. This is separate from a received discovery response or remote
tool result, whose ordinary content follows its own delivery contract. A local
failure is not proof of no remote effect.

Current inspection admits `get_card.id`, `get_tree.rootId`, and optional `list_cards.parent` only under the [exact card identity contract](#exact-card-identity-contract): `project` or a valid hierarchical non-root ID. Omitted `parent` means unrestricted discovery. Malformed IDs reject before executor entry without trimming, aliasing or normalization; a syntactically valid absent card instead enters execution and returns an ordinary failed not-found result. Successful result publication and subsequent admission permit correction in the same activation, not guaranteed continuation or retry. Strict failures in consumed canonical card heads, records or conversation indexes, unrelated I/O and publication uncertainty retain their escaping boundaries; they are not argument failures.

Planner `create_card` and `edit_card` require `title` and reject empty or whitespace-only input without trimming meaningful title bytes. Analyst/Planner creation and Planner editing reject supplied `priority` or `urgency` keys; neither is a current card field. Both creation contracts reject the obsolete `depends_on` key even if empty.

Schema-invalid arguments, including a missing edit title or a Planner creation type outside the bound enum, settle as `rejected_before_execution` without executor entry or store access and do not fail the activation. An unchanged title still enters execution: target, authority and status checks precede the no-op decision.

Analyst create's depth denials and `delete_card`'s explicit-target denials (`project`, missing, or unauthorized) are executed failed results with one denied audit. A running-card veto also settles as one executed failed result with one denied `card.delete` audit. It names the actual running member, which need not have been explicitly requested, and leaves every requested subtree unchanged: the owner checks the union before publishing any tombstone. The model may continue after these denials. Strict store corruption and other unclassified domain errors escape rather than settling as denials.

Successful `list_agent_sessions` and `list_processes_tool` data contain byte-packed `sessions` and `processes` pages. Successful `read_runtime_events` and `read_runtime_errors` data contain byte-packed `events` and `errors` pages whose page total is the selected newest tail and whose separate `total_lines` is the full matching retained line count. `read_agent_session` selects one byte-packed section: omitted or `section:'messages'` returns `{session,ownership,segment_id,segment_version,section:'messages',has_segment_context,total_visible_entries,messages}`, where `messages.total` is the selected last-N tail count; `section:'context'` returns the same metadata with `section:'context'` and a zero-or-one-item `context` page containing the complete current projected segment-context object, using ordinary JSON slices when necessary. Context accepts no `last_n`. All pages are fresh stateless observations, project before packing, and measure the complete settled success envelope against `response_bytes`. Continuation positions do not confer a snapshot; consumers compare the returned exact segment identity across pages rather than trusting equal numeric versions.

`section:'diagnostics'` uses the same admitted strict current-segment read and
common metadata, with a whole-item `diagnostics` collection. Select actual rows
of kinds `activity`, `model_issue`, `model_recovered`, `content_policy_refusal`,
`tool_call` and `tool_result` in source order **before** applying `last_n`
(1–1000, default 50). Narrative text, prepared instructions and inherited
synthesized notices are not diagnostic evidence. Each item preserves exact public
message identity, timestamp, kind, role, round and message/block coordinates with
`origin:'segment_row'`, plus recorded tool/call identity where present. Activation
items expose event/input ID and instruction availability; prepared metadata adds
activation/node ID and recorded caller linkage, omitting role/node/parent text and
card title with `instructions_omitted:true`. Other items contain a public
UTF-8-safe prefix of at most 512 bytes, `preview_utf8_bytes`,
`content_utf8_bytes` and `preview_complete`. UTF-8 scalar boundaries are preserved.
These counts describe the complete public preview source, not private stored
bytes. Failed tool results preview the error, successful results the public result
JSON; both expose factual `success` and recorded `settlement_origin`. Calls and
results stay separate; no pairing, causal inference or execution proof is added.

Diagnostic metadata includes `scope:'current_segment_rows'`,
`total_diagnostic_entries` before tail selection, `selected_diagnostic_entries`,
`omitted_earlier_diagnostic_entries`, and selected source-order
`first_message_id`, `last_message_id`, `first_timestamp`, `last_timestamp`
(null when empty). Inherited notices count only in `total_visible_entries`, never
these diagnostic counts/endpoints. `historical_segments_included:false` and
`inherited_notices_included:false` disclose scope, not historical absence.
`next:null` exhausts only the selected tail. A zero-match result is not proof of
no prior activation/failure. Summaries are authored context, not fresh execution
evidence. Diagnostic positions require zero `item_byte_offset`; an item plus its
fixed settled envelope that cannot fit raises the ordinary budget-too-small
failure, never hex slicing or identifier truncation.

`section:'message',message_id` resolves an exact ID across current visible entries,
not merely the default tail, and rejects `last_n`. It returns common metadata and
a one-item losslessly packed `message` page with the same public
entry. Outside that possibly sliced entry, `entry_origin` is `segment_row` or
`carried_synthesized_notice`; the latter also supplies
`original_event_metadata:'not_available'`. Its epoch/round/ordering fields are
projection placeholders, not original historical event facts. Missing IDs fail
with `agent_message_not_found` and the selected segment locator; there is no
historical fallback. Decode hex chunks, concatenate at decoded-byte positions,
then UTF-8-decode and JSON-parse the whole item. Copy `next` unchanged with the
same query; a final slice endpoint is not a continuation. Compare exact segment
identity and coverage endpoints; even an unchanged segment UUID can grow. Changed
selection/rows require a fresh observation, not snapshot/retry machinery.
Current card lifecycle and runtime status remain `get_card`/`get_status`
observations; unknown effects never authorize replay.
A failure is the one top-level `{success:false,error,data?,guidance?}` ToolResult.
Persisted result `data` remains opaque unknown JSON.

Each Analyst submission starts one strict source round with an exact system/activity marker payload `{agent_name:<configured-analyst>,event:'activation_open',input_id,timestamp,instructions}` and no `card_id`.
Card-agent markers use the same exact fields plus `card_id`; both forms require the marker timestamp to equal the row timestamp and `input_id` to be a canonical UUID.
Ordinary model-backed submissions append that marker and one operator user-text row as one ordered batch; confirmed restart appends only its marker and user confirmation row. Workspace focus is prepared context, never an ingress or compaction-source row. Previously valid marker-first histories with ordinary system-text rows remain strict-valid (including after compaction); no retained note is removed or reinterpreted.
Global-agent conversations permit no preamble.
Unmarked, malformed, wrong-agent/card, or mixed history fails strict ordinary reads rather than receiving an inferred boundary.

`AnalystSession` is a plain serial coordinator with `idle | conversing | failed | disposed` ownership.

An error escaping the exact invoked-tool await after its durable call and before its result rejects that submission with the original error. When the error is not publication uncertainty, the drained parked turn is successfully abandoned, and application disposal has not won, the session returns to idle with restart confirmation cleared so a later explicit submission is a fresh activation. Strict preparation/project-context failures, result/continuation publication errors, failed abandonment, and cleanup errors still poison the session; the narrow capacity exceptions below do not weaken those boundaries. Publication uncertainty remains fatal. The later submission strict-reads only its selected global session and applies the outstanding-suffix rule above before fresh ingress. It never automatically retries or continues the old tools.
One accepted operation owns its caller deferred, tracker, abort controller, current step, and immutable `acceptedOperationId`; its registered tracker consumer is the only caller-delivery authority.
That accepted identity marks ingress and confirmed-restart publication.
Initial, tool-continuation, and plain-text-repair provider invocations each allocate a distinct fresh source ID and carry the exact canonical input in the direct LLM phase.
Deferred startup rechecks exact operation authority before ingress and nested admission.
Positively typed orientation mandatory-budget and prepared static-surface capacity failures are reusable pre-ingress preparation rejections, alongside the existing returned focus-budget rejection. They preserve prior restart confirmation and publish no ingress or substitute context. Invalid topology, numerical/configuration invariants and strict consuming failures remain poisoning.
An initial or continuation `LocalExactAdmissionError` restores reusable Analyst admission only with both `source:primary_local` and `reason:capacity`, after the exact inner invocation lease, owned progress/observers and internal settlement have completed normally. The original rejection is delivered only then; restart confirmation is cleared. Already accepted ingress, tool effects, published compaction and all already-published tool results, if any, remain durable; the rejected pass creates no fabricated primary error/evidence row and replays nothing. Each later explicit submission prepares fresh tree/focus/static context on the same retained conversation, with no automatic resend or guarantee of fit. Internal-summary admission (even typed capacity), configuration-only primary admission, wrapped summary construction, persistence, observer, cleanup, invariant, outcome-unknown and unclassified rejection retain poisoning/fatal precedence.
There is no Analyst-turn cancellation authority, backend method or callback, response flag, transcript notice, fabricated tool result, or hidden generic terminal/cancellation winner.
Closing an observation socket does not cancel an accepted global turn.
Application teardown, unlike project Stop, closes internal Analyst admission even before the first turn. HTTP admission does not reserve a turn. If an already admitted `POST /api/chat` first reaches `AnalystRuntime.submit` after closure, the runtime rejects it without creating a session, appending ingress or starting provider work.

For an already accepted Analyst operation that owns an initial or continuation provider handoff, teardown cancels and settles the operation and joins owned completion before final Conversation LLM disposal. Every returned tool call is matched without executor entry or model continuation before the submission rejects with the exact disposal reason.
If disposal re-enters after ordinary ingress publication has entered, the writer finishes exactly the one two-row activation/user batch; the submission then rejects with the exact disposal reason before conversation reread or provider admission, and the outer tracker and Conversation LLM join successfully.

Server composition derives one immutable discriminated restart capability from the selected authentication policy and boot-owned restart port.
Authenticated composition without that port fails; disabled authentication produces only `{available:false}`.
That exact capability reaches runtime status, the Analyst tool/session, and REST routes. A scheduled chat restart is acknowledged only on REST response finish (`reply.raw`); no socket acknowledgement exists.
The sole public status projector maps its discriminator to `restart_server_available`; no downstream consumer re-derives availability from authentication or combines a boolean with an optional port.

Restart confirmation is one move-only in-memory capability.
Admission transfers it from idle to the accepted operation, reusable non-scheduling settlement restores it before delivery and returns `confirmation_required`, and only successful `RestartPort.schedule()` consumes it.
Exact `RESTART SERVER` first publishes the accepted-operation activation and user rows in one two-row batch, rechecks authority after the whole writer/observer boundary, and then enters scheduling.
If application disposal re-enters after that publication starts but before the writer returns, the two-row batch remains the sole second-submission effect, the submission rejects with the exact disposal reason, and scheduling is suppressed.
If disposal instead re-enters synchronously from an already-entered `RestartPort.schedule()`, schedule entry wins: the port is called once, the confirmation is consumed, and the submission returns `scheduled`; disposal still closes later admission.
Neither outcome appends fallback or cancellation rows, duplicates publication or scheduling, or implies process restart acknowledgement.

Conversation tool settlement has only caller-supplied result settlement, optional ordinary continuation, and direct owner disposal.
If disposal re-enters after an ordinary tool-result writer starts, that writer appends one `tool_result` row per wave member with ID `<sourceInputId>:tool-result:<toolCallId>`, role `tool`, the original tool name and call ID, and content equal to the JSON encoding of the caller-supplied result.
The result settlement and outer Analyst submission then reject with the exact disposal reason, while internal settlement, the outer tracker, and Conversation LLM joins succeed; later admission is closed and no continuation context, conversation reread for continuation, nested provider call, fabricated failure, or cancellation text is admitted.
Successful `restart_server` settlement without continuation has the same entered-writer ownership and a distinct public outcome: its one row has that exact identity/shape and the caller-supplied successful `restart_server` result, the no-continuation settlement and outer submission reject with the exact disposal reason, internal settlement and joins succeed, later admission is closed, and no restart confirmation is installed.
In both cases Analyst application cleanup succeeds when its process-containment branches succeed.
When cancellation suppresses a terminal handoff during terminal-error publication, the persisted terminal error and provider-exchange facts remain authoritative, no Analyst notice is appended, and the outer operation consumes the returned terminal outcome before rejecting with the exact disposal reason. When synchronous terminal handoff actually entered first, its existing terminal completion/notice policy remains authoritative. Neither path reads history or fabricates a tool settlement.

The references above to caller-supplied results describe the existing entered-writer lifecycle only; the current caller supplies a nominal action settlement, not a wire envelope.
The append owner writes the settlement authority's exact canonical bytes and returns the same settled ToolResult and bytes through the LLM actor.
Analyst stores that returned result only after durable append and passes it unchanged to immediate REST results, whose live projection outbound-projects arguments only. Conversation invalidations supply live observation to other clients without activity fan-out.
Successful restart no-continuation settlement likewise returns the authority-created facts before confirmation handling.

Every bounded tool response is admitted against canonical bytes of the final settled ToolResult, not an inner payload estimate.
Current and immutable card summaries use one shared summary projector and therefore apply the same truncation and byte-fit decisions. Neither surface has a notification section.

Provider completion owns canonical conversation publication and all writer observers, mandatory publication of any current provider exchange, synchronous enclosing-owner handoff carrying the exact terminal input, and only then direct promise delivery. Earlier failures publish individually before continuation without claiming terminal persistence.
Analyst handoff installs outer settlement before promise callbacks: message completion needs no second row, while provider/model issue preserves `${terminalSource}:error` and evidence before the Analyst writes required `${terminalSource}:message`.
Disposal cannot replace entered completion or evidence, an already-entered synchronous handoff, its required notice, or their exact failure; cancellation that becomes owned during terminal publication suppresses only the not-yet-entered handoff as specified above.
Canonical writer failure authorizes no read, retry, fallback, compensation, or second append.
Direct LLM disposal/join retains the complete frozen tool context and concrete `ChildInvocationLease`, and shutdown starts all exact joins before propagating a stable failure.
Card result claim still pairs the existing `CardActivationOwner` winner with direct `continuation_closed` before record publication, so Stop joins the no-continuation settlement without adding another owner.

Every autonomous, Analyst, repair, continuation, and refine-summary invocation receives a fresh opaque UUID source input generated by its owner.
That per-call input identity and the invocation owner's session identity are distinct from the stable source-session identity carried by the validated provider conversation projection.
Ordinary persisted actor turns require the invocation and source-session identities to be equal.
For original source UUID `S` and provider tool-call ID `T`, settlement identities are `${S}:tool-call:${T}` and `${S}:tool-result:${T}`.
Provider call IDs need not be unique across source inputs. Shared UI exchange matching
uses the existing compound session/source-input/call identity, not call ID alone.
Success and failure both use `tool_result`; the next invocation UUID is unrelated.
Attempt index orders transport attempts only within one invocation.

Live sync has independent acknowledged leases for global Agents, one card's Agent sessions, one conversation, and one LLM exchange.
Conversation invalidations carry exact current `segment_id` and displayed `segment_version` plus nullable final operator-visible message ID. Pending hints coalesce in accepted arrival order, including lower numeric versions. Numeric versions are not monotonic freshness: rollback followed by recompaction can publish the same ordinal with a different UUID.
Message IDs have no ordering authority.
Reconnect creates fresh lease generations and authoritative REST reloads.

## Startup and Run recovery

After successful strict startup recovery from a dirty shutdown—a process error, kill, crash, or host failure—the stopped card chain is structurally consistent for a later explicit Run; recovery neither executes work nor guarantees semantic completeness.
Malformed canonical input or failed publication may prevent server availability, and file persistence offers no guarantee against data loss.
For example, a child may be DONE while its parent's last account still says it is waiting. Recovery does not reactivate that child. Conversely, an interrupted invocation may have had effects even if its evidence never reached disk. Repetition can duplicate those effects, and missed work may never be caught up.

For interrupted project work, the Manager in Lean or Planner in the alternatives can verify current results within its authority as useful, credit established work and pursue only the safe, authorized remainder. It reports unresolved effects and withholds unsafe dependent work rather than blindly replaying the invocation. STOPPED needs no reopening and proves neither failure nor safety. An outcome-unknown Saivage publication is different: it is fatal in the affected process before **any** follow-up, including inspection, reporting or cleanup.

Startup first consumes the canonical linked current-card projection and requires a nonempty project-rooted authority. Every reached head/selected ordinary document is strict; card/record documents have no torn-suffix repair. Reached tombstones are strictly consumed and terminate traversal without descendant access. Admission does not open old card predecessors: missing or malformed unconsumed card history does not block startup, but any historical request that reaches that data fails strictly. Broken current selections still block startup; successful startup is not historical certification.
Traversal admits only active cards through workflow and parent/type admission: a reached retained tombstone terminates startup traversal before workflow lookup, record validation, conversation initialization, or conversation truncation for that card, and its descendants are not read.
It checks each non-root active type against its reached active parent's compiled admission.
It then strictly reads the exact selected global Analyst conversation index and every distinct node-agent index derived from each admitted card's compiled workflow. Valid empty indexes are sufficient; startup creates none of these required indexes. Only after all required indexes are admitted does startup consume the event/control app log, then each required session's optional provider-exchange stream in deterministic Analyst/card-session order. It reads the selected global Oversight catalog once: if present, it strictly validates that catalog and consumes its optional evidence stream even when scheduling is disabled; if absent, it does not read Oversight evidence. Only after these reads does startup consume each required session's current conversation segment, require each declared bootstrap record head/selected acceptance, and consume each present configured record head/selected acceptance. Optional heads are validated only when present, never created. Remaining exact growing-file owners share the unchanged validated torn-suffix rule; heads/documents do not. No repair sweep, eager predecessor certification or smaller startup certificate is introduced.
The selected global Analyst index is required even before its first segment or operator message. The selected Oversight index is not required or initialized at startup; actual check use retains its owner-local lazy initialization. The common generated-state gate above remains unchanged for server startup and CLI init, including all admitted card-session current bodies and evidence, even on stopped cards. It completes before Fastify transport services, Supervisor startup settlement, MCP reconciliation, or listening. Server composition additionally strictly consumes the established selected Oversight current conversation, even when scheduling is disabled. Evidence admission covers attempts across all conversation segments of the currently selected required sessions and established selected Oversight, not every historical provider writer: retained tombstoned cards, descendants below tombstones, removed card-agent assignments, and formerly selected global sessions are excluded. Exact retained-tombstone routes still validate their exact head and selected document when admitted. Startup neither discovers those excluded streams nor certifies cross-file logical-ID uniqueness.
Valid settled, final-assistant-text, and other text-ended history remains byte-identical; no text position proves interruption.
After lifecycle exclusion, required config/canonical admission and workflow binding,
composition strictly consumes configured Analyst current history, then configured
Oversight current history only if its exact index exists. Each owner closes its
[outstanding suffix with permanent uncertainty-only results](#retained-conversation-contracts).
Missing required Analyst state, missing indexed Oversight segment and malformed
catalogs fail. Only exact optional Oversight-index absence permits a no-op; it stays absent.
Complete malformed or invalid history also fails unchanged.
The exact current-conversation owner may truncate an unterminated final physical suffix only after full retained-prefix validation against index, genesis, session, source metadata, and conversation semantics, at startup or ordinary use, including consumed stopped-card streams. Bounded global startup settlement appends no recovery notice, new ingress, provider evidence, or follow-up work; it neither replays nor asserts prior effects. CLI init retains its existing reads and gains no global corrective settlement.
After these bounded global operations, Supervisor startup strictly selects the canonical linked running chain and settles it before usable stopped runtime, MCP reconciliation, listener/readiness, or operator admission. Startup creates no activation owner, structural wait, provider request, tool replay, or Run. Empty running-chain selection does not skip the preceding global operations. This ordering is not all-or-nothing validation: a permitted tail truncation or global mate may commit before a later topology failure. The first failure stops progression; publication uncertainty reaches the fatal boundary before any next subject or cleanup.

Startup and explicit Run use the same Supervisor selection across all canonical linked membership, proving that every linked `running` card belongs to one unique project-rooted chain; missing links, malformed parent identity, branching, and a running card below a non-running ancestor fail before card recovery correction writes. Earlier boot admission may already have consumed the app log or truncated a permitted tail, and fresh-startup global mates may already have committed.
Every selected card is then processed as one leaf-to-root unit.
Its distinct configured agent sessions stabilize in graph order, skipping action nodes; immediately after all of that card's sessions stabilize, that card is published stopped before recovery advances to its ancestor. Execution logs are not recovery inputs.
Lean projects and goals select `planner`, `design-reviewer`, `manager` and `reviewer`; leaves select `executor`. These are configured names, not runtime roles.
The Supervisor alone recovers the card chain at startup or explicit Run after same-process Stop. It accepts only configured card-scoped sessions and consumes canonical `ValidatedConversation` call facts before applying card policy. Separate actual-use and configured-global startup settlement covers only the exact session's outstanding suffix, without chain selection, state classification, notice, old continuation or session scan. Ordinary reads, Stop, repair, confirmed restart and live Oversight checks do not authorize settlement.
Recovery makes an explicit local visibility decision for every current message kind before classification and rejects an unsupported runtime kind before filtering or state derivation.
`activity` and `provider_private` are ignored when deriving implicit state; every other current kind is recovery-visible.
For an OpenAI Responses bundle, only the marked visible rows control text, tool, and terminal state, while the private row remains persisted for provider replay.
Empty, system-prompt-only, settled-terminal, and exact settled-recovery sessions are read-only.
An outstanding suffix takes precedence over even a successful last result. The entire group must belong to the latest interrupted activation, including compacted continuations. The Supervisor preserves the prefix, appends the missing `outcome_unknown:true` failures in order in one append, then adds one recovery notice. A fresh process finding all results but no notice classifies the session normally without duplicating results. Provider/text-pending sessions receive only the notice.
Gaps, nonfinal outstanding calls and malformed canonical data fail directly at card-activation or Analyst-submission use, before its activation marker or provider request. Lifecycle admission is unchanged. Settlement publication uncertainty, or uncertainty while publishing the following activation, is fatal and authorizes no read, retry, second result, context append, provider request, cleanup, or reconciliation.
An unfinished `activate_card` is always ordinary interruption: a running child is independently in the reset set, while a terminal or other non-running child is unchanged.
No child result is read, formatted, reconstructed, or replayed.
Ordinary read-only projections never enter bounded settlement; global fresh startup does not enter the card interruption-classification/notice path.

Every non-clean classification strictly validates the latest `activation_open` marker's role, card, session, and `input_id`.
The recovery notice uses `${inputId}:model-recovered` and `deterministicRoundId('pre', inputId)` and counts as settled only when that exact notice is the final canonical source row after the marker.
A malformed association, collision, or older notice followed by newer same-activation work fails rather than reusing the deterministic ID.
A fresh STOPPED activation has a fresh marker and can later receive its own distinct notice.

After all configured sessions for one selected card stabilize, `stopRunning` immediately publishes that card `stopped`, regardless of whether stabilization appended `model_recovered` or recognized an exact final existing notice as read-only clean conversation state.
The notice never waives lifecycle settlement.
The source must be running. Supervisor full-chain recovery and exact joined live-descendant interruption share this singular domain operation and its sole durable reason `recovery stopped lifecycle`; other literals are invalid and are not normalized. The Supervisor's startup/Run operation remains the only conversation-corrective chain orchestration owner, while urgent interruption does not invoke recovery; exact selected-session settlement at later activation use is owner-local and is not orchestration.
The first stabilization or publication error ends that correction attempt without later card/session read, write, retry, rollback, or reconciliation. Ordinary startup failure may dispose already registered non-persistence resources; publication uncertainty instead reaches the non-returning fatal boundary without halt or cleanup.
Stopped descendants below the remaining unique running ancestor prefix are a valid committed prefix. After known partial failure, only a genuinely new process may freshly select and settle it on startup; same-process Stop leaves its running chain for a later explicit Run. Neither path retries an uncertain result. If all cards are already stopped, startup writes no card corrections and a later Run directly selects project `STOPPED`; bounded configured-global settlement still applies.

On explicit Run after full settlement, `activateStopped` changes only the recovered project from stopped to running after the supervisor has installed its prepared owner. Ordinary activation passes the selected STOPPED entry to the processor; native entry refusal settles without dispatching it. Startup does not activate project.
Descendants remain stopped until their exact live parent delegates ordinary activation.
Generic mutation cannot perform running-to-stopped or stopped-to-running.
There is no transaction, recovery generation, graph cursor, old-node inference, or atomicity guarantee.

## Project notices

`notices.broadcast` (`POST /api/notices`) accepts only JSON `{body:string}`
and no query parameters. The text must be nonblank, well-formed Unicode,
at most 1,024 UTF-16 code units. Admitted text is preserved, including spaces
and line breaks. Never include secrets: this is model input. Operator-session
admission applies (deployment-isolated disabled mode or bearer header, never
URL credentials). Publication requires open application admission, not Analyst
availability, intervention readiness or a particular card. Running, paused,
stopped and pre-hold GC inventory permit it. The GC hold refuses with 409
`WorkGcBusy`. Other declared errors are 401 for denied authentication, 400 for
invalid input and an opaque 500 for unexpected ordinary failure.

Only successful publication returns 200 `{published:true,notice_id,created_at}`.
There is no body echo, recipient list, delivery count, control event or read
endpoint. Equal submissions are separate publications. A missing or invalid
response does not establish nonpublication.

* `broadcast` carries the operator's `body` and applies independently to
  every card agent (including `project`)
  and configured global Analyst and Oversight sessions, including those first
  used later on new cards. There is no roster snapshot, status filter or
  designated recipient. Direct external Analyst MCP clients, action nodes and
  hooks have no independent primary session for presentation.
* `work_deleted` applies only to agents of the physical owner card, even if
  cancelled, not ancestors, siblings or globals. Each affected card gets one
  row per collection, in first-confirmed order: `card_id`, positive
  `deleted_count`, nonnegative `deleted_logical_bytes`, `examples` and
  `omitted_count`. Counts and bytes are safe integers. Up to the first five eligible
  distinct complete card-work-relative paths (each ≤128 UTF-8 bytes) are
  examples. Oversized, ambiguous, control-bearing or protected names are
  omitted, not truncated. Example count plus nonnegative omissions equals
  deleted count. Names are untrusted data; no file contents or absolute paths
  are supplied. A past removal does not prove current absence.

Neither kind is a card mailbox notification. Neither changes lifecycle,
queues an interruption, arbitrates `emit_result`, propagates changes, opens
a session, starts work or grants authority. Dormant sessions may never see
anything. Publication does not access tombstones or establish lazy Oversight.

### Presentation and progress

Each logical primary invocation, including tool and corrective continuations,
selects the oldest applicable rows after its exact session's cursor. The
request-only user block carries publication sequence, UTC time, kind and text
or deletion details (without repeating the owner ID). Its JSON `{rows,more}`
fits 8,192 UTF-8 bytes and at most eight rows. Skip only other audiences;
never split or bypass an applicable row. Overflow and arrivals after selection
wait for another ordinary primary, even when the current request is parked.
No turn runs just to drain notices. Compaction, summary calls and retries use
the frozen selection, not another read. Startup, Stop, recovery, confirmed
restart and observation do not select notices.

Only after persisting a valid primary message or tool turn, before handoff,
the still-owning, uncancelled session replaces its cursor with the last newly
selected position. No advance on inherited context alone, refusal, error or
cancellation. A known cursor prepublication failure produces a fixed local
warning without discarding the handoff or retrying. Interruption or missing
progress can repeat presentation. There is no transcript insertion, guarantee
of recall, acknowledgment or exactly-once delivery. Strict selection failure
fails the invocation; publication uncertainty is fatal before any follow-up.

### Notice storage

The lazy `.saivage/agents/project-notices.jsonl` has one strict
`{version:1,type:"project-notices",rows:[...]}` per newline, either a single
broadcast or a nonempty batch of deletion rows for distinct cards. Each row
has a unique UUIDv4 `id`, UTC `created_at`, `kind` and its variant fields.
Sequence is the one-based flattened ordinal, not timestamp order. Publication
and selection synchronously consume the full feed. Invalid complete data,
empty files and rows too large to present individually fail. Only ordinary
selection and broadcast can truncate an identifiable torn suffix after a
valid nonempty prefix; GC publication refuses it.

The lazy exact session `notice-cursor.json` is a strict replacement
`{format_version:1,kind:"notice-cursor",session_id,sequence,notice_id}`.
Absence means no progress. The session, positive safe sequence and UUID must
match that exact applicable row on fresh selection. An absent feed means
empty, never permission to ignore an existing cursor. No previous slot,
clamping, startup scan or pruning applies. Files and ordinary agent file reads
exclude these private files, including resolved aliases.

## Notifications and reviewer arbitration

The durable notification target is one `card_id`, and `queue_notification` is the only public agent-facing notification tool. It requires `card_id`, `kind`, `body`, and exact lowercase `urgency:'normal'|'urgent'`; roles and session IDs are not targets and urgency is not stored in `CardNotification`. The card type's configured designated recipient receives context through its card-scoped session regardless of which agent runs the current node.

The exact denial outcomes are missing `{queued:false,reason:'missing_card',card_id}`, persisted terminal `{queued:false,reason:'terminal_card',card_id,status:'done'|'failed'|'cancelled'}`, closed current activation `{queued:false,reason:'activation_closed',card_id}`, and Oversight planning-ineligible `{queued:false,reason:'planning_ineligible',card_id}`. Confirmed success is `{queued:true,card_id,notification_id,body,interruption}`; `body` is the submitting call's own text, not a queue read. Interruption is `not_requested`, `not_applicable`, `interrupted` with exact completed `stopped_card_ids`, or `suppressed` for cancellation/runtime ineligibility/stale ownership with exact completed-prefix `stopped_card_ids`. The closed result carries no winner discriminator because durable status may still be running. Saivage neither retries nor redirects that invocation. Analyst notification and non-record write/edit use runtime cancellation admission rather than intervention readiness; cancel also has no intervention-readiness requirement. Create, reopen, delete, reconfigure, and record mutation retain their operation-specific intervention readiness and audited denials.

Successful queueing acknowledges durable enqueue, not delivery. Only a node run by the designated recipient uses the append-before-remove delivery path at entry, ordinary tool continuation, applicable plain-text correction, and same-node `emit_result` arbitration. Recipient entry appends the labeled notices individually before exact selected-ID removal. When pending notices intercept a schema-valid recipient submission and a corrective re-arm is available, one continuation batch contains the original call's failed result with reason `pending_notifications`, the selected notices in order, the configured correction and the reconsideration and remaining-attempt diagnostics. Exhaustion precedes delivery and removal of that batch. Only known append success permits removal of exactly the selected IDs. Append failure removes nothing; a crash after append and before removal may duplicate visible context.

Expected owned cancellation during urgent interruption, including an internal summary, waits for actual provider evidence publication and actor joins before returning the existing queue receipt and interruption outcome. It produces the matching Analyst tool result and normal audit outcome, not a second enqueue. A distinct provider, recorder or evidence failure remains a genuine failure even when cancellation races it: a failed request can follow a committed enqueue and is not proof of no queue effect. There is no universal post-enqueue partial-result protocol or repair of old unmatched calls. Publication uncertainty remains fatal before result/audit construction, stopped publication or any follow-up.

Urgent submission selects exact committed ancestors and captures the nearest eligible real running owner, node ordinal, current child leases and installed active suffix before enqueue. It appends the target first and eligible path notices bottom-up, skipping DONE, FAILED, CANCELLED and BLOCKED only for synthesized ancestor notices; each notice names the original descendant via the immediate child. After known appends, while runtime admission is running, the Supervisor revalidates and claims the exact complete scope before cancelling. Conflicts suppress without stealing another winner. The surviving boundary's old node has no continuation; its synchronous consumer emits the compiled interruption event and installs a guarded recipient task, which cannot prepare LLM/session/records or dispatch before the Supervisor joins the old node and descendants. The boundary stays running and retains its original parent direction. Stopped descendants publish leaf-to-root; each released child lease delivers `{status:'stopped',summary}`, exposed by `activate_card` as a matched failed result with `outcome:'stopped'`. When project itself is targeted the joined old root also publishes stopped and is replaced inside the same run through a fresh STOPPED activation; there is no parent lease or second Run. Public notification callers are global, not members of that card-owner chain. Stop/application halt owns takeover and complete containment; publication uncertainty is fatal before follow-up. Without an eligible active owner only selected enqueues occur; no activation or Run is created.

A nonrecipient nonterminal edge accepts without inspecting or delivering the queue. At a nonrecipient DONE edge, all ordinary acceptance gates run first; the final synchronous queue decision either claims the ordinary terminal route when empty or follows the required conditional edge while retaining accepted evidence when nonempty. The recipient handler owns later append-before-remove delivery and must traverse its configured path to a terminal.

On project and goal cards, pending context diverts `lean` approval to Manager
`manage`. In `classic-typed` and `classic-git`, goals route accepted review with pending context through Planner
`handle-notifications` and then review again; approved project review proceeds
nonterminally to Planner `assess-completion`, whose recipient admission handles
pending context. Classic-typed architecture routes accepted system review to
Executor `draft` and requires component and system review again.

There is no every-later-arrival guarantee: configured BLOCKED/FAILED, runtime refusal/failure, and cancellation may clear admitted notifications without recipient delivery. After the result or cancellation winner claim, later attempts receive `activation_closed` and create no enqueue version.

Public queue operations belong only to configured global Analyst/Oversight. Internal queue evidence remains private; historical Planner calls remain unchanged recorded facts, not supported current invocations.

Ordinary card query surfaces provide no explicit queue collection, count, membership, IDs/bodies, availability field, direction discriminator, or delivery receipt. Generic version/time/diff/invalidation observations may signal or support inference of hidden queue activity and are not a supported queue query. Explicit enqueue attempts/results, delivered context, and opaque retained conversation evidence remain visible through their existing contracts.

Pause does not interrupt these synchronous terminal sections; continuation parks only if it later reaches the single provider-admission frontier.

## Explicit image observations

Image metadata, a selected recorded PNG and a fresh source file are different
evidence. Only the positive typed result occurrence selects recorded pixels;
recording never proves provider delivery or perception.

`view_image({path,max_dimension?})` inspects one explicit PNG/JPEG in an ordinary
contained project path, `project:///`, `work:///`, or admitted `tmp:///`.
A `tmp:///` image source requires a card-bound caller whose own card matches the
selected authority anchor, the `view_image` workspace grant, and a valid target
card ID. The target need not be the caller's card. Selected configuration and
publication-shaped names are not image sources
(see [workspace content admission](#workspace-discovery-and-provider-facing-tool-evidence)).
Record, system and `cardwork:///` URLs, directories, outside-resolved paths,
secret/hidden/internal/attic paths remain refused by workspace admission. `read`
remains text/directory-only; commands mentioning image paths attach nothing.
Custom named agents opt in rather than inheriting capabilities from their names.

Omission selects longest-side 1600; the sole override is integer 1..16384 or
`'original'`. EXIF rotation/reflection precedes aspect-preserving Lanczos3 inside
resize without enlargement or JPEG shrink-on-load. Conversion is sRGB full-colour
PNG, preserves alpha and strips metadata; no crop, padding, flattening, palette
quantization, source modification or conversion retry. Original bypasses only
local spatial reduction, not normalization, resource bounds or provider processing.
Source admission is at most 32 MiB, one frame, and 40,000,000 decoded pixels;
selected PNG is at most 16 MiB. Animation (including APNG), fake/truncated input
and hard-limit excess fail once with bounded guidance. A tall image is not refused
solely for exceeding 8K/16K on one side. Illegible text needs a focused screenshot
or larger local override, not invented interpretation. Screenshots must be
non-secret: text redaction cannot certify or remove pixel secrets.

The common successful tool result has optional nonempty ordered `content` of strict
`{type:'text',text:string}` and `{type:'image',image:<descriptor>}` blocks. The
removed singular `image` field is rejected. Each explicit image selects an
immutable conversation-owned PNG through a strict `{id,mime_type:'image/png',width,height,byte_length,sha256}`
descriptor. The common typed envelope is producer-neutral: only successful executed
results can carry explicit images, with all canonical exchange/policy/evidence/hash
commitments intact. Every image occurrence retains its content order and exact
source session; ordinary `data` has no attachment authority. Failed and
non-executed results cannot select images. `view_image` emits one image block and
native MCP supplies ordered native images through the same descriptor contract.
No arbitrary `data.image`/`image_url` promotion exists. `view_image` strict safe data records
`source_path`, raw `source_dimensions`, upright `oriented_dimensions`, selected
`sent_dimensions`, `orientation_applied`, spatial-only `resized`, actual sent/upright
`scale:{x,y}` and selected `max_dimension`. Descriptor dimensions equal sent dimensions.
Snapshot publication precedes the ordinary single result append. Unselected artifacts
remain ignored forever. There is no image index, deduplication, GC or lossless guarantee.
Reopen/continuation uses selected bytes even after source overwrite/deletion. Actual
binary use validates exact length/hash/decoded dimensions; missing/corrupt selected
bytes fail strictly without original-path recovery. Metadata readers consume only
descriptors, not an image inventory. Cancellation after asynchronous conversion
prevents publication; committed-but-unselected snapshots are not deleted. Publication
uncertainty retains the fatal boundary, and tool effects are never replayed.

Responses and Codex emit one native `function_call_output` with the originating
`call_id`: ordinary settled metadata as `input_text`, followed by every text and
selected PNG `input_image` part in content order, without an extra user utterance.
PNG data URLs appear only in image parts, without `detail`
(provider default `auto`). Public Responses remains JSON/`stream:false`; Codex
remains SSE/`stream:true`. Saivage rejects image-bearing Chat requests before
dispatch, even when `imageInput` is explicitly enabled; it does not downgrade
pixels to text. Exact `gpt-6.2-sol` and `gpt-6.2-astra` default to image capability
when the effective transport is `openai-responses` or `openai-codex-backend`,
unless an explicit `imageInput` override applies. `gpt-6.3-astra` has no such
default: custom image use requires an effective `imageInput: true` declaration
and compatible non-Chat transport. Image-enabled bindings require
an image-compatible primary and fixed summary candidate. Retained observations
still require image capability at use, even after tool removal.

For GPT-6.2 tool and image use in Saivage with OpenAI's API, use compatible
Responses. OpenAI's [GPT-6.2 migration quickstart](https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra.md#migration-quickstart)
requires Responses for tool calls and says to omit `temperature` on Chat. The
[Codex model listing](https://developers.openai.com/codex/models/) includes both
exact IDs; Codex use requires a separately qualified configuration. The listing
does not establish entitlement or endpoint compatibility.

Saivage's generic Chat path for operator-configured gateways is unchanged for
these two IDs. It can admit non-image requests with or without native tools
according to the effective capabilities and sends the selected model ID and
numeric `temperature`. This is not a promise of compatibility with OpenAI's
GPT-6.2 Chat API. An explicit endpoint is not proof of compatibility, and normal
provider errors remain visible.

For each emitted image occurrence local reservation is
`2 * ceil(sentWidth/32) * ceil(sentHeight/32)`. Final admission adds those reservations
to `ceil(UTF-8 bytes of complete serialized body / 4)`, including base64. A separate
32 MiB image-bearing serialized-wire cap is a size obstruction eligible for ordinary
bounded local compaction. Text-only estimates are unchanged. This deterministic
best-effort heuristic does not measure provider tokens, determine billing or prove
fit. Hash/admission/dispatch bind exact retained bytes; no subsequent file read or
pixel injection occurs after admission.

As of 2026-12-12, OpenAI's [GPT-6.3 Astra model card](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
lists `gpt-6.3-astra`, Responses, Chat Completions, function calling and image
input. The [migration guide](https://developers.openai.com/api/docs/guides/latest-model)
documents Responses use. Prefer a qualified Responses route for Planner;
qualify Codex and custom gateways separately. The GPT-6.2 Chat restrictions
above do not establish GPT-6.3 behavior. Neither the listings nor model selection
in OpenCode proves account access, gateway compatibility, exclusive tool choice
or acceptance of every Chat parameter.

The GPT-6.3 Astra card and the API cards for [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)
and [GPT-6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra)
each list a 1,050,000-token context window, 922,000 maximum input tokens and
128,000 maximum output tokens. The GPT-6.2 cards list text and image input
and text output. The Codex listing separately gives default contexts of 500,000
tokens for GPT-6.2 Sol and 272,000 for each Astra model in Codex.
Neither set of numbers supplies Saivage defaults. Saivage uses the
operator's `contextWindowTokens`, `maxOutputTokens` and request budgets for local
admission, with no independent maximum-input capability field. Configure budgets
conservatively for the actual transport and service; passing local admission does
not guarantee remote fit.

For ordinary refine source, only a successful result with an image block in
top-level `content` binds the projected arguments, result metadata and all
ordered blocks into one indivisible synthetic user message. Any separately
labeled guidance parts must fit in the same request with it. Text-only blocks
stay in the settled result text, which can span folds. Summary folds consume
actual source-session snapshots, never the internal summary session's paths, and
cannot split/duplicate an image to fit. Covered images become lossy summary prose;
later compactions consume inherited summary/current tail, never predecessor images.
Protected instructions remain text and images acquire no permanent protection.
Compaction source/token estimates add image wire weight plus raster reservation.
Local-exact qualification/ranking uses textual tuple bytes plus, per image,
`encodedPartBytes + 4*rasterReservation`, where encodedPartBytes is JSON image-part
framing plus data-URL prefix plus `4*ceil(byte_length/3)`. It requires strict accounting-
byte reduction and ranks smallest, tying toward the deeper cutoff. Preventive requires
strict estimated-token reduction/hard ceiling and ranks smallest estimated tokens;
authoritative takes the first strict token reduction. Descriptor-only fingerprints
exclude transient data URLs/buffers, so materialization does not alter freshness.

Public conversation JSON/websocket/copy/evidence expose bounded metadata only, not payloads or
internal physical image paths. Provider HTTP errors are classified from structured
markers but image-bearing response-body previews are suppressed to prevent echoed
pixels. Tool success means **image snapshot recorded**, not that a model saw it.

Authenticated `GET /api/agents/:id/conversation/images` admits the owning configured
session and exact indexed segment using `segment_version`, `segment_id`, `message_id`,
zero-based `content_index` and `image_id`. Only a successful executed public result's
typed image occurrence selects pixels. Source attribution comes from canonical
conversation state. Exact selected PNG length/hash/full decode/dimensions are checked;
the byte-identical PNG is returned with `no-store`/`nosniff`. Invalid locators are
400, absent selections 404, segment UUID conflicts 409 and broken consumed referenced
state bounded unavailable. No other images, originals, predecessors or private replay
are fallback authority. This capability is producer-neutral, including `view_image`
and ordered native MCP images; producer metadata only enriches labels.

The common caller-local Dialog defaults to no-upscale Fit and offers 1:1 CSS-pixel
inspection, same-result Previous/Next, keyboard/focus return, exact-locator Refresh
and explicit loading/error states. It preserves conversation history/scroll/follow
without visit storage and labels pixels **Image shown to model**, with the recorded
model-input/not-delivery qualifier. Files uses the same viewer, **Current source**:
`files.content` discriminates decoded static PNG/JPEG/WebP metadata, while authenticated
`GET /api/files/image?path=...` freshly admits/decodes current ordinary bytes by content
and returns them unmodified. Displayed source dimensions describe fetched bytes.
Limits are 32 MiB/40M source pixels, with unsupported/animated/corrupt input refused.
Both Files operations preserve pre-read lexical/resolved-path/card boundaries;
config/auth/private/conversation/attic aliases never become raw binary access.
Text/JSON/Markdown display and copy use the received view. Bearer headers, bounded JSON
failures, abort/late-response handling and viewer-local revoked object URLs apply;
no token URL, cache, persisted derivative or durable-format change is introduced.

## Activation admission, outcomes and cancellation

Planner control terminology below describes the bound parent function,
including Lean's Manager. It does not grant tools to an agent named `planner`.

### Activation owner model

`SupervisorRuntimeApi` owns one private `activationOwners` map and one status
field. It alone coordinates structure, current card, run identity/status,
status-derived intervention readiness, Pause, terminal winners and halt. Status
is internal uninitialized until startup succeeds; there is no second readiness flag.
Each plain `CardActivationOwner` has phase
`prepared_root|child_admission|active|settling` and winner `open|result|cancel|interrupt`.
One nullable halt freezes exact owners, one shared `RuntimeStoppedInterruption`
and promise. CardProcess remains a micro-actor; direct Conversation LLM is a
provider/tool state machine without BaseActor/event queue/lifecycle settlement.
Concrete CardService remains the singular card reader and strict schema owner.

Live LLM calls carry the complete frozen `toolInvocationContext`: exact session/
source/call/tool identity, external/process waits and mandatory child reservation.
`invokeToolForLlm` requires it before the optional signal; lower-level non-LLM
`invokeTool` may omit it. Analyst parses arguments first and carries the same
context but has neither activate capability nor Planner child-control port.

Planner activation/cancel/reopen use a port bound to the exact parent owner.
The provider does schema/immediate-child checks; Supervisor checks owner before
target I/O. Fresh child admission installs owner, relationship and lease before
running publication; currentness stays parent until success. Exact same-parent/
same-lease active or settling joins require no I/O. Natural result claims before
publication, joins work, removes structure/restores currentness/releases lease,
invalidates, then delivers. Publication uncertainty exits before all of these
follow-ups, not an ordinary halt or operational failure.

Run preparation installs prepared root/run/current root/one-shot launch token and
starting status before recovery or running publication. Launch consumes that
authority and opens execution. Application admission closes permanently only at
application shutdown. Natural release from running/pausing/paused completes the
gate while clearing owner/run/currentness and publishing stopped. Stop, App close
and ordinary actor-main failure share the one halt: success stopped admits
intervention; failure error rejects it. No publication-unknown path enters halt.

### Controlled interruption

Controlled interruption recognizes only the supplied aborted signal's exact reason,
including owned internal-summary cancellation. Settled attempts remain evidence
even between attempts or during retry wait. Cancellation between attempts adds
no exchange; cancellation of a started attempt can itself settle that attempt.
Neither authorizes retry or recovery. Summary evidence must publish before cancellation reaches
settlement/join. Distinct concurrent failure is not relabeled; recorder/projection
failure retains precedence. Publication uncertainty is fatal before cleanup/stopped
publication. Aborting alone never establishes successful join.

### Child activation and owner admission

Planner `activate_card` targets an explicitly selected immediate child with nonblank
direction. Before reading the target or joining an existing activation, the
Supervisor checks the exact parent owner and invocation lease and verifies that
the requested ID names an immediate child of that parent. It can join only an
active or settling owner with the same parent and lease. If no owner exists, it reads the
child through committed membership links. Each successful read returns exactly
the requested child. Initial absence returns not found; malformed canonical
state fails strictly. On the initial read, the Supervisor checks authority for
the reached child, requires a durably running parent, and selects entry with
`cardProcessEntryForStatus` from the child's current lifecycle.
For native source handoff, the Supervisor settles parent source writers and
publishes the parent checkpoint while retaining the exact owner/current-node
checks. It then reads the child again, rechecks that the parent is durably
running, and selects entry from the fresh lifecycle. If the child is now absent
or ineligible, or handoff authority is lost, the child does not start.

New activations enter through BACKLOG, CHANGED, BLOCKED or STOPPED. DONE, FAILED and CANCELLED have no entry, regardless of `instructions`. For an unchanged assignment:

- BLOCKED and STOPPED admit direct `activate_card({card_id,instructions})` under the checks above. Direction applies to this activation, not to the accepted brief or a historical phase.
- For an ownerless DONE or FAILED immediate child, the exact active parent with open admission and the required grant can use `reopen_card({card_id})`. This publishes CHANGED on that child alone, clearing its current lifecycle result, error and completion time while retaining status text, prior versions, accepted records and conversation evidence. It neither propagates to ancestors nor starts work. A later `activate_card` needs its own admission. CANCELLED cannot reopen.

The same distinction applies to a synthetic `runtime:repair` FAILED child. A later Run of a healthy ancestor can let the owning Planner reopen the child and activate it with unchanged placeholders. Replacing lost requirements first is recommended, not enforced.

**Restarting one child conversation.** `restart_child_conversation({card_id,agent_name})`
is a separate serial tool, shipped only to Lean Manager on `children`. Both
exact fields are mandatory, even on a leaf. No extra fields, defaults, lists,
wildcards or session selectors are accepted. Activation and reopening don't
confer this grant. There is no global, external Analyst MCP or UI control.

Admission through selection is synchronous. Before target I/O the Supervisor
checks the captured active parent, open winner, current interruptible agent
node, executing LLM session and matching compiled authority. The application
must admit work and the runtime must be running, without halt, interruption,
ownership transition, child wait, source task or GC hold. The parent must
be durably running. The freshly reached, linked live immediate child must
match the grant, have no activation owner in any phase and be in BACKLOG,
CHANGED, BLOCKED, STOPPED, DONE or FAILED. Only that child's compiled
card-session agent names qualify, not a model route or global identity.

The owner strictly reads that session alone. It refuses an empty catalog,
a restart without subsequent rows, or unanswered calls even after a partial
result prefix. Only existing authorized settlement can close that suffix.
A compacted segment with no remaining rows can still be restarted. An open
round alone doesn't imply active ownership. Expected denials return failed
tool results. A proven torn current tail may have been truncated even then;
missing required data, complete corruption and I/O failures remain errors,
not empty sessions or argument denials.

Success returns `data:{card_id,agent_name,session_id,previous_segment_id,previous_segment_version,segment_id,segment_version}`.
It means selection only. No child execution, lifecycle change, record edit,
mailbox consumption, project notice delivery or cursor reset follows. Other
sessions, existing effects and historical evidence remain. If the parent
is interrupted before recording the result, the selection can stand while
its call receives ordinary uncertainty settlement. A missing receipt proves
neither execution nor nonexecution and never justifies replay.

A non-activatable child is rejected without constructing a child owner or
processor, publishing the child as running, installing the child relationship
or making the child current, or starting child execution, including provider
work. A native post-handoff rejection can occur after publication of the
parent checkpoint and can trigger the existing runtime-failure halt path.
A durably running child without its exact owner is an invariant failure and is never reconstructed.

The supervisor coordinates every non-cancellation activation publication through the exact owner.
Terminal lifecycle publication still requires running source and one complete strict done, blocked, or failed target.
Processors return one final outcome only after required record/tool work and cleanup.

For a non-cancellation result, winner/settling selection precedes publication.
Publication and local joins precede one transition that removes the exact owner and relationship, restores parent currentness, and releases the lease.
Invalidation precedes deferred outcome delivery and caller continuation.

For a returned `done`, `failed`, or `blocked` child outcome, `activate_card`
returns tool success with `data:{card_id,outcome,result}`. The complete typed
result carries its narrative at `data.result.summary`; there is no outer
`data.summary`. Tool success means the activation tool completed normally, not
that the child is DONE or that the parent accepted its work. For a returned
`cancelled` or `stopped` outcome, the tool fails with an error and
`data:{card_id,outcome,summary}`; there is no typed result. Admission and other
tool failures are separate from these returned child outcomes.

If terminal publication becomes outcome-unknown at its direct primitive, a later genuinely new process may observe either the prior version or the newly canonical terminal version.
The failing process does not retry, reread, reconcile, write again, report the terminal result, naturally release ownership, or freeze/halt the graph.
It emits the fixed stderr diagnostic and exits.
After dead-owner verification and manual lock repair, a genuinely new server startup accepts either valid durable prefix through ordinary full-chain settlement before availability; a later explicit Run begins execution.

### Cancellation and reopening authority

The installed runtime's exact live-card map is the only resolver for running cancellation.
If a target or cancellable descendant is live, the request routes to those exact actors.
A running card with missing or duplicate live ownership is impossible and fails fast; no direct write fallback exists.

The Supervisor synchronously claims cancellation only if every owner in the exact live suffix is active with an open winner and every corresponding parent lease is admitted. A result or interruption claim conflicts with cancellation.
Cancellation remains a distinct publication authority, publishes deepest-first, preserves done descendants, settles once, and removes ownership only through the checked one-map transition.

Cancellation has its own status rule: every status except done and cancelled is cancellable.
This rule is separate from activation settlement and descendant completion.
Planner cancellation checks immediate-child identity and delegates owner-first through the exact parent port without target/status/subtree reads.
Analyst cancellation rejects the root and preflights the complete requested subtree; any done or cancelled member rejects the entire request before cancellation, and the operation may reach the runtime port while running/pausing/paused.
Supervisor remains the lifecycle owner: it claims active suffixes, publishes deepest-first, skips and preserves noncancellable stored descendants, rejects a noncancellable requested stored target, and fails on durable running state without an owner.
Direct domain cancellation is for verified nonrunning/stopped work under lifecycle-lock and permission admission.

An ordinary failure before the live claim or in a stored-only cancellation does not itself halt the Run. After the claim, an ordinary failure, including one while cancelling stored descendants, starts a `runtime_failure` halt if the same Run is still installed and no halt has taken over. Stop, application close or a `publication_failure` halt from publishing a live owner's status stays in charge. The Supervisor rethrows the original failure or takeover interruption without waiting for containment. Publication outcome unknown is fatal before any halt, reporting or cleanup.

Cancellation is not transactional. Published status changes and pending-notification removals stand even if a later step fails. A rejected cancellation returns no partial `cancelled_card_ids` receipt. Only after runtime cancellation succeeds does the Analyst mutation attempt change propagation and include its separate `propagation` report in the success result.

Analyst record mutation has a separate exhaustive `analystRecordEditEffect`: backlog, changed, running, and stopped preserve their status; blocked, done, and failed reopen to changed; cancelled rejects.
For changed, stopped, and reopening targets, record-specific propagation shares one target-inclusive path through the first running card (inclusive), or through root if none is running. Only encountered blocked, done, or failed cards transition to changed; already-changed targets and ancestors receive no repeated changed transition. It attempts an ordinary change notification to the edited target and each ancestor whose compiled `permittedChildTypes` is nonempty, including the first running ancestor when child-capable, then stops there. Cancelled ancestors are not reopened; the runtime notification owner retains authority to refuse notification.
Each genuinely accepted edit or whole-record write may add its own fresh advisory notice, even when earlier notices remain queued. Per-call recipients remain unique, with no cross-call deduplication, retry, delivery acknowledgement, or guaranteed delivery/action. Preserving lifecycle does not suppress record versions or notification card versions. Propagation creates no activation and retains ordinary refusal and partial-report semantics. Backlog still notifies only child-capable ancestors, not the edited target; running still notifies only the target.
Analyst mutation owners supply a direct edit summary to generic or record-specific changed propagation. After lifecycle effects, propagation masks protected paths, normalizes whitespace and bounds that summary to 1000 characters before constructing `Card changed: …` notices with fresh UUIDs, timestamps, and `source: 'card_changed'`. It does not guess secrets from assignments or ordinary text. Stored notification source strings remain opaque historical provenance; earlier source values remain readable and are not reinterpreted as current instructions or a separate correction API.
Changed does not relax conjunctive record admission: stopped or settled-paused runtime intervention readiness, exact linked target, writer glob, every operation-required tool, applicable card-agent scope, and no existing workflow draft for Analyst mutations remain required. Cancelled targets and open workflow drafts remain denied without stealing or discarding the draft.
The first-class Analyst `reopen_card` mutation is admitted only while intervention-ready for an existing target whose current status is exactly blocked, done, or failed.
It edits no content and delegates target-to-ancestor reopening and notification to normal changed propagation.
The card-scoped Planner `reopen_card` instead accepts `{card_id}` and delegates through the exact captured `PlannerChildControlPort`. Before target I/O, the Supervisor requires that captured parent activation to remain its active/open owner with no halt, stop, cancellation, result, settling, or application-close fence. It then requires an ownerless exact immediate child whose status is exactly done or failed. Parent, root, grandchild, other-branch, missing, blocked, changed, backlog, running, stopped, and cancelled targets reject before effects.
After complete admission, the Supervisor uses that parent owner as the sole authority for one existing `publish(parent, () => CardService.setStatus(childCardId, 'changed'))` boundary. Success returns only `{card_id,status:'changed'}` and appends exactly one child status version; it clears only the current lifecycle result, error, and completion through the existing changed effect, preserves pending notifications and all other card fields, and leaves immutable historical versions and accepted records readable. It creates no child owner, parent or ancestor version, changed propagation, notification, dispatch, control-action audit, record rewrite, retry, or automatic activation. A repeated call sees changed and rejects without another append; a later genuinely new done or failed completion may be reopened again.
Expected admission denials are ordinary tool failures and do not initiate a runtime halt. Publication outcome unknown follows the existing immediate fatal boundary and is never converted to an operational result. Any other publication failure begins the existing `publication_failure` halt and the Planner receives the retained stopped interruption rather than success or a recoverable tool failure; a halt raised during publication behaves the same. No path rereads the outcome, retries, compensates, cleans up, or fabricates history.
Immediate-child Planner `edit_card` is independent: an effective backlog/changed/stopped delta edits in place; an effective blocked/failed delta publishes changed then metadata; running/done/cancelled reject; and an empty effective patch publishes nothing and never reopens.

## Runtime controls and application containment

Run owns project execution; Pause gates future autonomous provider admission;
Resume continues that same Run. Project Stop contains execution without disposing
the server or MCP listeners. Application close/restart closes all application
admissions and joins registered cleanup. None replays prior tools.

### Run and cooperative Pause

Runtime lifecycle is process-local and is held in one Supervisor status field.
It begins at internal `uninitialized`; successful Supervisor startup establishes the initial empty ownership/gate state, strictly selects the linked running chain, settles configured card sessions and stopped lifecycles leaf-to-root, and only then publishes `stopped`.
A failed startup attempt leaves the field `uninitialized`, public status reads fail fast, and Analyst intervention rejects.
`uninitialized` is not a public runtime-status or response value.
After startup, the field contains exactly `stopped | starting | running | pausing | paused | closing | error`: only `stopped` and settled `paused` admit Analyst intervention, while every other status rejects.
This process-local mutation-admission rule is distinct from the public server readiness probe at `GET /health/ready`.

The supervisor owns the complete Run sequence.
Preparation validates the complete linked running set. A nonempty project-rooted chain selects STOPPED. With no running chain, the startable project card's lifecycle selects BACKLOG, CHANGED, BLOCKED or STOPPED, not the runtime's `stopped` status.
The Supervisor installs the project owner, Run identity, current root and opaque one-shot launch authority as `starting`. It settles any selected chain leaf-to-root with per-operation prepared-owner authority checks, then prepares native source when configured and publishes project as `running`.
Launch checks owner and application admissibility, consumes that exact authority and sets the runtime to `running`. It rechecks admission after notifying observers and opens the gate. Ordinarily it passes the selected entry to the root processor, installs activation observers and returns the same authoritative runtime-state projection as `/api/state` without waiting for execution to finish.
A synchronous failure from authority consumption through observer installation rejects Start rather than returning an expected refusal. Later activation rejection goes to the installed observer.
A preparation or launch failure returns no successful Run result and never manufactures a second launch authority.

The non-null runtime state is built on demand and contains exactly the public projection of Supervisor status, fixed project identity, lifecycle-lock PID/start time, `current_card_id`, and the read observation `updated_at`.
The lifecycle identity is injected from the acquired lock handle and remains stable for the server process; only `updated_at` changes with observation.
The supervisor owns no runtime-state or intervention-readiness cache: it directly mutates lifecycle status and gate state for Run, Pause, Resume, and Stop, and its read-only intervention facet checks that same current status at invocation.
A Pause request closes admission to new autonomous-card provider entry.
Only autonomous-card provider entry observes `RuntimeGate.waitUntilOpen()` at the single cooperative Pause frontier immediately before provider transport. Global Analyst and Oversight entry has no card gate; invocation currentness and cancellation still apply.
Pause does not interrupt already-admitted external, tool, or process work; that work may finish, and its continuation parks only when it reaches the next provider admission.
At most one frontier parks, and Resume clears and schedules it once.
The Analyst `pause_runtime` tool admits only `running`, and `resume_runtime` admits only settled `paused`; every wrong public status is an ordinary failed tool result with `runtime_status`, including guidance to use `start_project` when stopped. The model may therefore choose another action in the same turn. These tool-boundary checks do not weaken the Supervisor's synchronous Run-identity/currentness authority or convert its invariant/publication failures. Analyst `stop_project` has no status precheck: it always delegates to the Supervisor so stopped/no-live remains `{status:'stopped',contained:false}`, live or closing callers join the one halt, and a retained halt failure remains the same rejection.

Analyst `start_project` success means project launch, not project completion. Expected Supervisor refusals settle as ordinary executed-tool failures (`success:false`) with the error and `status`, `started:false`, `stopped` and `refusal`, not `runtime`. The tool also returns an ordinary failure for `WorkGcBusyError`; other exceptions propagate. Pre-launch refusal reasons are `application_closing`, `runtime_not_stopped` and `root_not_startable`; terminal-root metadata also carries `card_id:'project'` and `card_status:'done'|'failed'|'cancelled'`. A terminal-root refusal launches no project work, installs no activation owner/Run and performs no interrupted-chain corrective settlement. Existing owning reads remain unchanged. Missing/malformed consumed state and impossible topology still fail strictly.

Only native entry refusal makes Start wait after launch for the prepared root's own settlement. An untouched clean parent qualifies the native refusal but does not settle it. Only natural release with the matching BLOCKED result yields a `StartProjectResult` with `refusal.reason:'entry_refused'`, the entry summary in `error`, `started:false`, `stopped:true`, `status:'stopped'` and `runtime:null`. These fields describe that release, not a later Run.

For DONE/FAILED, inspect the reason and current requirements; only an authorized, intervention-ready global Analyst `reopen_card({cardId:'project'})` can prepare a subsequent separately authorized Start. DONE may remain done. CANCELLED requires operator disposition, not automatic replacement/reset. Paused uses authorized `resume_runtime` for the same Run; running needs no new Start. Closing belongs to the lifecycle/operator owner. Refusal metadata is neither a no-effects guarantee nor permission to retry. Every operation retains independent admission/authority. Unexpected invocation exceptions remain thrown/unsettled, and unknown effects/publication uncertainty retain their existing uncertainty/fatal boundaries; no blind replay or retrospective rewriting of old outcomes is permitted.
Runtime state and compact status contain neither internal `uninitialized` nor synthetic counters, tick values, active-work classifier, actor diagnostics, phase, caller, or session telemetry.

The supervisor's inline current leaf is the sole current-card authority.
Child entry publishes that child only after owner/relationship installation and successful running publication; child settlement restores the immediate parent before continuation.
Pause and closing retain currentness.
Natural root fulfillment first proves no process-local owned child remains, then before any terminal root publication invokes the complete durable selector exactly once and requires the result to be exactly `[project]`.
Missing, branching, discontinuous, empty, or additional-running-card topology rejects the outcome while root bytes, version, and `running` status remain unchanged.
Ordinary release follows successful publication, postcommit processing and processor join. For native entry refusal the runtime instead commits `git-workflow-blocked` at step `enter` and releases directly, without processor activation, provider turn, postcommit hook or ordinary processor join.
Natural release clears owner/run/currentness and the old Pause callback while publishing process-local `stopped`; there is no post-publication chain reread or separate readiness value. If release notification throws after detachment, the waiting root rejects directly. Neither committed BLOCKED nor visible `stopped` alone settles Start.

REST Pause, Resume, and `stop_project` are bodyless operations.
Absence is their only accepted request shape; every supplied payload, including `{}` and `null`, receives that route's local 400 validation response before runtime mutation.
`restart_server` is the only operation in this group with a request body and accepts exactly the strict JSON object `{confirmation:'RESTART SERVER'}`.

Startup correction starts no work. A Run recovering an interrupted chain selects STOPPED for project alone.
It installs no descendant owners or old ancestor waits.
Any later legitimate activation constructs a fresh plain `CardActivationOwner` and ready `CardProcessActor` rather than reusing settled process-local ownership.

### Project Stop and the singular halt

`stop_project` is a non-domain, restartable project-runtime halt.
Starting/running/pausing/paused synchronously installs the single intervention-rejecting `closing` status, closes the gate, revokes prepared launch and parent admission, freezes the exact owner map, and creates one shared `RuntimeStoppedInterruption`.
Stop never initiates domain cancellation and never itself writes a card, root result, child ToolResult, provider round, or Stop-caused durable event.
Before any await, every admitted or settling child lease becomes terminally interrupted, every owner settlement rejects, and every owner is aborted and disposed.
This intentionally abandons a near-terminal result or cancellation that had not completed before the freeze; its durable publication may already exist or may be absent.
Exact authority fences prevent every late continuation from publishing, activating, or naturally releasing after freeze.

Only after synchronous settlement does the halt start every memoized processor join and one runtime-process-root termination.
On synchronous root launch failure, publication uncertainty is fatal before any halt or follow-up. Otherwise, if the same Run remains installed and no halt has won, the Supervisor starts one `runtime_failure` halt and rejects the root owner's settlement with the cause. An existing halt and its settlement stand. Start rejects with the original error without awaiting containment.
Actor-main invariant failure synchronously notifies its exact current owner and starts or joins this same halt; it creates no ordinary card result and no second halt or App path.
Supervisor processor activation observes both activation rejection and either path's subsequent result-settlement rejection. A current-owner settlement-phase invariant rejection starts or joins this same singular `runtime_failure` halt and retains the original invariant error as that owner's halt and settlement failure evidence. A stale observer with a remaining live run or retained halt still starts or joins containment as applicable without attributing its obsolete error to a current owner. With neither Run nor halt, there is nothing to contain; this does not prevent direct rejection of a detached root still awaiting refusal settlement. Publication-outcome-unknown activation rejection retains its distinct immediate fatal boundary.
During native entry settlement, a winning chain check failure or ordinary BLOCKED publication failure rejects the root and Start with the original cause. If Stop wins before release, both reject with the shared `RuntimeStoppedInterruption`, even after BLOCKED publication. Start does not wait for halt completion.

Containment failure selection is independent of the trigger, owner rejection and completion timing. Within CardProcess, failure precedence is pre-join cleanup, frozen LLM joins, tracker join, lifecycle failure, retiring-node join and finally runtime projection notification if active LLM actors were cleared. This is not the order work starts: the retiring-node join starts before the LLM joins. Supervisor order begins with the initial `closing` status notification, then ownership invalidation, then synchronous owner/action containment, frozen processor joins, source tasks, urgent settlements, process-root termination and final halt-state transition.
The first ordinary closing notification error is retained without changing the trigger or owner cause. A status notification error does not skip invalidation; neither error prevents lease interruption, owner rejection, aborts, joins or termination. Such failure retains the frozen graph in `error`; joining and later Stop calls reject with that failure.
The first failing slot wins without wrapping, so a cleanup error may be retained even though the exact actor error was logged and rejected locally.
Complete success verifies the identical frozen graph, completes the gate, clears ownership/run/currentness, publishes `stopped`, and maps every joining Stop to `{status:'stopped',contained:true}`; the status-derived facet then admits intervention.
Any interruption/join/termination or actor-main failure retains the halt and graph, publishes `error`, and rejects both intervention and every later Stop with the same settled failure; Run/Pause/Resume remain unavailable and service restart is required.
With no live run or halt Stop returns `{status:'stopped',contained:false}`.
A later authorized Run after successful halt settles any remaining running chain before launch. With no such chain, a still-blocked project selects BLOCKED, not STOPPED.
Publication uncertainty takes immediate fatal precedence even over an earlier ordinary error. No further read, retry, result, halt, logging or cleanup follows that boundary.

### Application close and component process ownership

The App terminal coordinator is separate and deliberately best effort.
`App.stop()`, SIGINT/SIGTERM, startup failure, and acknowledged authenticated `restart_server` converge on the sole coordinator in `src/boot/app.ts`; no entry or cleanup leaf calls `stopProject` or cancellation.
Its runtime admission closer permanently closes application admission and synchronously starts or joins the same supervisor halt before the coordinator's first await; the runtime cleanup leaf awaits that exact operation.
It individually catches every closer, then attempts cleanup leaves sequentially in reverse registration order, continuing after rejection or timeout.
Registered runtime, Analyst, external Analyst, Oversight, MCP, process and transport
owners coexist with LiveSync, Fastify, subscription and lifecycle-lock cleanup.
The coordinator bounds each registered leaf, not just a fixed three-component list.

Server composition creates the one shared process registry, allocates exact disjoint runtime, Analyst, and MCP root scopes beneath its registry root, and creates the one shared runner before composing component mechanics.
The registry alone owns group/scope truth and exact scope/category authorization.
The runner owns no component roots; its declared public API exposes no registry/root object reference or undeclared broad access and intentionally exposes only narrow registry-mediated launch, lifecycle, and scope operations.
Exact scope/category admission constrains supported ordinary calls and is not containment of the trusted root-capable agent.
Each exact root is injected only into its owner.
Composition registers runtime, Analyst, Oversight, process and transport cleanup, including LiveSync disposal, before fallible startup settlement. After generated-state admission and bound-workflow construction, composition performs bounded configured-global settlement immediately before Supervisor startup. Supervisor settles the interrupted card chain while uninitialized, then composition reconciles the exact startup-selected persisted MCP configuration to convergence and installs that manager exactly once behind the required narrow invocation port before routes and listening.
Rejected or non-converged MCP reconciliation does not install MCP or expose transport; it may occur after known committed card correction. Ordinary startup failures use the App terminal coordinator and registered reverse-order component cleanup without retry or desired-config rollback; publication uncertainty reaches the fatal boundary before cleanup.

Application shutdown cleanup terminates and joins current component-owned work without becoming card recovery or graph-position authority.

Executor nodes, Analyst sessions, and MCP revisions allocate one exact direct scope under their injected component root.
Their lifecycle uses exact direct close-and-contain, not close followed by tree selection.
Closing an empty direct scope retires it synchronously.
Closing a nonempty scope blocks new launch and retains it only until the last exact member has positive absence.
The first positive absence marks the captured record confirmed, removes its registry and direct-scope memberships, retires an empty closed direct scope, calls its absence effect once, and resolves settlement once.
A concurrent observer of that same captured record idempotently uses its already-confirmed absence; it does not repeat membership removal or absence delivery. Unverifiable groups remain retained.
Unverifiable groups and their closed scopes remain retained.
Lost group authority (including EPERM or failed signal dispatch) is sticky. The registry notifies the exact launch once with its first diagnostic; later exit, apparent absence or repeated cleanup never authorizes another numeric-PGID probe or signal. The runner exposes `unavailable`, not running or completed. New waits reject promptly, as do outstanding ordinary command waits, without joining output drains. An outstanding `spawnCaptured` settlement instead joins bounded stream cleanup before rejecting. The presentation stays inspectable until server disposal; retirement consumes only exited/failed/killed entries. No ended time or successful terminal outcome is fabricated. Failed cleanup still blocks Run and owner replacement.

Current process evidence independently records group tracked/absent/unverifiable (tracked is not certified liveness), its first diagnostic, actual leader exit code/signal/time, and first leader error/time. Child error is not exit -1. Each stdout/stderr records open, EOF, or close without EOF; interactive streams are not_captured by the runner. First capture-error diagnostics are independent: EOF or an open stream can coexist with capture failure. Later actual events enrich copied snapshots without restoring authority or successful completion. Known capture errors retain their original rejection precedence; later errors remain visible to new waits. Outside `spawnCaptured`, loss of group authority neither destroys streams nor starts a drain timeout.

In `GET /api/processes` and successful `list_processes_tool` results, `timed_out` is true when the finite operation executor or native Git workflow has decided to terminate that command because its execution deadline won. The decision is visible before termination settles, even if the leader exited with code zero or group authority becomes unavailable. False means no such decision was recorded at the time of the snapshot, not that the command succeeded.

An expired `run_command` or `wait_process` wait, a signal or missing exit code, explicit kill, interruption, MCP operation timeout, termination grace, group verification or capture settlement limit does not set `timed_out`. The flag is not a retained execution disposition. A command can retire before the next query; earlier recorded lists keep their original values, including older timeout estimates based on status and exit code.

Unavailable command tools return a bounded failed result without successful data, identifying the process and known facts and directing operator service-level intervention, never ownership takeover. Unavailable wait rejection does not trigger automatic kill. API and successful `list_processes_tool` queries share the typed evidence projection; ordinary observations are not scanned. Query success is not process success. Optional status filtering admits unavailable, complete/sliced pages remain byte bounded, and `get_status.runningProcesses` counts only running. Retained list data remains a generic recorded observation: omitted old evidence stays unrecorded; canonical readers/current-primary composition never reinterpret it through today's required API schema.
There is no scope/group scan, tombstone, historical-ID set, retry, or repair path.

Process presentation normally has one owner-visible lifetime: launch, live or unconsumed result, final owner consumption, then retirement. Foreground `run_command`, terminal `wait_process`, and confirmed `kill_process` copy the terminal record and form their result before retiring it; terminal capture failure is likewise consumed and then reported unchanged.

`wait:false`, a running `timeout_ms:0` inspection and wait expiry neither kill the command nor consume its result. Interruption of a timed `wait_process` fails only that observation, even if the background command exits before the tool reports the interruption. While the scope remains open, a later wait can collect the unconsumed output and exit status or the original capture failure. In contrast, interruption of a foreground `run_command` wait after launch requests termination and joins it. On confirmed success the tool returns the partial result and retires the presentation. Unavailable evidence does not trigger automatic kill.

Closing the exact direct scope is the final consumer for all residual terminal presentations. Scope-tree containment joins confirmed group absence and both readable drains for its successfully stopped selections. Both paths also join bounded stream settlement for selected `spawnCaptured` group failures, not group absence. They join every eligible settlement even when another rejects, retire eligible entries, then propagate the first ordinary settlement rejection. Failed or unconfirmed groups, unrelated scopes/categories, and previously naturally completed presentations outside the selection remain present. Already-entered waits and kills retain their captured terminal record and output despite retirement; publication uncertainty is fatal without retirement or follow-up.

Stdio MCP consumes exact launch terminal/capture facts in its terminal observer, closes readiness/admission on transport or process loss and joins the existing shared ProcessRunner direct-scope containment. A leader exit or EOF alone never certifies group absence. Projection remains stopping/pending until containment and operation settlement finish; known failure can remain error after successful containment. Failed/unverifiable containment retains error/failed ownership and blocks a successor. The observer never awaits its own public stop join, and only starts its settlement join after the observer itself settles. Permanent runtime-admission/handle/caller fences, connection-owned roots lifetime, classified discovery settlement and correlated native-response telemetry remain unchanged. Publication uncertainty escapes before inspection, closure or cleanup. Process lists are current-lifetime snapshots, not execution history; after successful shared retirement the process ID is unknown to wait/kill and absent from lists. There is no fixed bound on outstanding jobs or unavailable entries. Returned canonical `work:///` output URLs remain independently readable subject to ordinary Files admission and file availability; retirement neither deletes output nor promises retention.

Selected process tools recommend a long appropriate supported wait when only completion is actionable; waits return early on completion. Shorter/zero waits or background execution serve purposeful intermediate inspection or genuinely independent nonconflicting permitted work, not repeated unchanged checks or shell sleeps. The wait ceiling (default 120000 ms, maximum 600000 ms) is not a command lifetime limit; ownership, containment and actual terminal-result consumption remain unchanged.

Each process-owning component leaf closes admission/revokes callbacks and starts exact root termination before any await, then awaits it with its actor/session/operation joins.
A fulfilled `ProcessStopReport` is successful only when `failed` is empty.
Runtime project Stop and App runtime cleanup share the supervisor halt's one runtime-root termination rather than overlapping it.
MCP retains its unrelated direct containment mechanics.
Analyst application cleanup synchronously starts its retained session's exact direct containment, then exact Analyst-root containment, then joins the session; root rejection has precedence, otherwise any failed root report or rejected direct/session settlement fails Analyst cleanup.
A timed-out component may continue only in its root while later disjoint-root leaves run.

MCP manager admission closure is the manager-level invocation fence.
Its synchronous prefix rejects every later manager invocation before runtime or transport delegation, closes every retained MCP runtime, and starts or retrieves each runtime's one exact direct-containment promise during the App admission phase before cleanup leaves.
MCP cleanup reuses those same runtime-owned settlements, starts exact MCP-root containment only after obtaining them, and joins all retained runtime stops (including admitted inner operations), root containment, and current reconciliation.
A rejected root containment is rethrown unchanged; otherwise a failed root report or any rejected direct/reconciliation settlement fails MCP cleanup.
The runtime collection clears only after complete success.

## Command and workspace tools

Commands, workspace reads/writes and Webfetch have distinct admission and evidence
contracts. Shell capability does not broaden supported Files, record or image APIs.

### Command environment

The shared positive-allowlist command environment inherits exactly `PATH`, `HOME`, `USER`, `LANG`, `TERM`, every `LC_*` locale name, and the four optional Git identity names `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, and `GIT_COMMITTER_EMAIL` from the Saivage process. Supplied values pass through verbatim, including empty strings; absent names remain absent. Saivage supplies no Git identity, performs no identity precheck, and leaves validation to Git at use. Every other inherited name is excluded, including undeclared Saivage, provider, and deployment variables, arbitrary unknown names, `GIT_CONFIG` and related configuration overrides, `GIT_SSH`, and `GIT_SSH_COMMAND`; there is no `GIT_*` prefix admission.

Ordinary `run_command` children start from that shared environment, then receive the runner's explicit project locators and, when card-bound, the card workspace locators below. The tool has no caller-supplied environment overlay. Stdio MCP children also start from the same shared environment, followed by that server entry's exact configured `env` overlay. The stdio MCP overlay is separate from inherited environment policy, is not filtered by secret-like key names, and wins on duplicate names.
Streamable HTTP MCP does not launch a child process.

For compiled `shell.run` node actions and `afterActivationCommit`, the captured
runner starts with the shared environment, sets `PROJECT_ROOT` and `SAIVAGE_ROOT`
to the project root, then applies the action's explicit `env`. That overlay wins
on duplicate inherited names, but the compiler rejects either exact root name
in the overlay. Explicit values do not expand the inherited allowlist.

Operator YAML and the exact lazy `.saivage/config/mcp-servers.json` connection-definition file are the two MCP server-entry authorities. Duplicate names fail, without precedence. Dynamic definitions are configuration preserved by reset and complete backup, not generated runtime state; they never autostart. `show_config` remains the YAML effective-config projection.
Every strict `stdio` entry requires a nonempty `command`, may contain only `args`, `env`, `disabled`, and `autostart` in addition to its discriminator, and remains fully validated when disabled.
Every strict `streamable-http` entry requires one absolute `http:` or `https:` URL and may contain only `disabled` and `autostart` in addition to its discriminator.
Missing transport fields, cross-transport fields, unknown fields, relative or malformed URLs, and non-HTTP(S) protocols fail configuration validation before MCP lifecycle or transport work.

`run_command` executes its command as one argument to `bash -c`.
`timeout_ms` is its sole wait timeout; there is no inactivity-timeout input.
Every successful `run_command`, `wait_process`, and `kill_process` has data exactly `{process_id,exit_code,status,stdout,stderr,stdout_complete,stderr_complete,stdout_url,stderr_url,stdout_bytes,stderr_bytes}`. `process_id` is exactly `proc-` plus twelve lowercase hexadecimal digits. Each URL is a canonical query/fragment-free `work:///processes/<process_id>/{stdout,stderr}.log` or `work:///cards/<card-id>/processes/<process_id>/{stdout,stderr}.log`; card IDs satisfy the current card grammar, the decoded process segment equals `process_id`, and both URLs name the same card/non-card directory. `stdout_bytes` and `stderr_bytes` count the exact raw captured buffers.

Each stream is read once as one buffer. Streaming UTF-8 decoding preserves an initial BOM, omits an incomplete final code point, and otherwise uses ordinary replacement decoding. The head uses the largest scalar-safe endpoint under both 2,048 UTF-8 bytes and 30 lines; newline terminates a line, a nonempty final segment is a line, the thirtieth newline is included, and CR in CRLF remains text. The two heads and flags are independent. A flag is true only when no raw suffix was buffered and the emitted prefix is the complete decoded capture. The complete settled response budget still applies.

Both the producer and the primary projector use `validateProcessToolResult()` in `src/contracts/process-result-validation.ts` to validate successful process results. It strictly parses the data, including each head's UTF-8 byte and line limits. One call to `settleToolActionOutcome` returns the strict outbound `providerResult` and its canonical JSON, `settledResultBytes`. The validator first measures that complete envelope with both URLs and any guidance in full, before URL omission or guidance suppression. It must not exceed 32,768 UTF-8 bytes. The validator then requires `providerResult` to report success and contain data whose canonical JSON equals that of the original parsed data. Scalar-safe cuts are made when producing the heads; validation does not require a stable-prefix certificate. A canonical identity or URL that makes fixed metadata too large fails rather than being shortened. This measurement is not a byte claim about the originally retained row serialization: the independent tool-row result hash still binds the original content, while harmless key order, escaping, and whitespace differences remain acceptable on unmarked rows when current semantics pass.
A terminal result is consumed after result formation and its ID leaves current process observation; background and timed-out running results remain outstanding for later consumption or scope closure.
A missing or empty cwd and canonical `project:///` select the project root; plain relative cwd values are project-relative and contained; native absolute cwd values resolve directly with the same execution authority as a system URL naming that destination; `project:///...` selects a contained project descendant; and `system:///` or `system:///...` selects the system root or descendant.
Scoped URL classification precedes native filesystem resolution. Malformed scoped URLs, scoped URL query/fragment cwd values, unknown scoped schemes, and the `record`, `tmp`, `work`, and `cardwork` schemes fail before launch. Colon, percent, query and fragment characters in native absolute filenames are filesystem characters, not URL syntax. Relative and explicit project paths retain parent-segment and escaping-symlink rejection; native absolute paths use ordinary native normalization. OS accessibility failures retain ordinary runner behavior.

The `run_command` definition describes where command work belongs for the caller's scope, independently of the selected agent prompt. Global commands receive no card workspace variables or directory setup from Saivage. Project source edits, builds and tests normally stay in the project workspace. For card-bound `run_command` (including `project`), the runtime derives four absolute locators from the bound card, not from cwd or command text:

| Variable | Value |
| --- | --- |
| `SAIVAGE_CARD_WORK_ROOT` | The project's `.saivage/work/cards/<cardId>` |
| `SAIVAGE_CARD_PUBLIC_ROOT` | Its `public` child |
| `SAIVAGE_CARD_REPOS_ROOT` | Its `repos` child |
| `SAIVAGE_CARD_SHELL_ROOT` | The same absolute string as `SAIVAGE_CARD_PUBLIC_ROOT`, never the old `shell` pathname |

After cwd admission and before spawn, the tool lazily creates both canonical areas with ordinary Node defaults. It rejects nonordinary or symlink components in the owned layout, does not inspect or clear existing contents, and does not launch on a layout failure. Earlier successful directory creation is not undone. It does not consult or create a `shell` entry. An externally adopted `shell` symlink serves legacy pathname lookups only. A global invocation creates no card workspace and gets none of the four variables, even if the host has them set. Compiled `shell.run` node actions and `afterActivationCommit` do not receive these automatic card-tool bindings; an explicitly configured literal is not a runtime-derived card locator.

Purpose-named children of `public`, such as `"$SAIVAGE_CARD_PUBLIC_ROOT/install-check"`, hold disposable copies, extraction areas, caches and intermediate work. Named private checkouts belong under `repos`; private means no shared checkout or automatic handoff, not secret storage or containment. The areas are reusable across commands and later activations. Cwd still defaults to the project root; HOME, TMPDIR, caches, process scope and project-owned captures are unchanged. Task-justified external work remains available in already-authorized scope, without granting unrelated changes, global installs or destructive cleanup. External files have no `work:///` locators or automatic `gc-work` coverage. Task owners preserve unrelated files and identify needed evidence before disposing of their own temporary artifacts.

`processes/` and `tmp/` remain reserved; project-root `.card-*-work` siblings are not part of the workspace layout. `public` and `repos` are ordinary concrete work, not administrative roots or retention exemptions. A current reference to a concrete file or subtree can protect it without protecting siblings; a card-root mention alone does not protect its contents. Old unreferenced files can be eligible only on reached live `done` or `cancelled` cards, subject to the card horizon and other protections. There is no automatic cleanup on completion, re-entry or startup; explicit GC keeps directories, and separately consented generated-state reset still covers the entire work root. The locators and ordinary layout grant neither workspace-tool access nor exclusive write ownership. Supported agent-prompt replacement does not replace configured tool definitions.

The managed-process registry consumes child `error` events immediately from spawn return, so a handled OS launch failure cannot independently crash the runtime, and it never registers a process group without a positive leader PID.
Raw output-readable `error` events and ordinary output append-open failures are recorded by the launch's capture owner rather than thrown from stream handlers. After registry-confirmed absence and both readable drains, they force the final presentation to `failed` while retaining any known leader exit code/signal, and the original error reaches terminal-settlement awaiters including command tools and the stdio MCP observer.

A separately selected [`resolve_workspace_url`](#resolve-a-workspace-url) can
observe the native path behind a filesystem workspace URL for independently
authorized command use. `run_command` does not interpret workspace URLs in
shell text, and a resolution does not confer command or source-write authority.

Workspace `read.read_mode` supports only `auto` and `text`; it controls the workspace tool's scoped text reads and is not the web fetch option.
Separately, `webfetch.read_mode` also supports only `auto` and `text`.
Ordinary web content fetches retain the 500,000-byte default and 1,000,000-byte hard `max_bytes` ceiling, existing text inference, binary metadata, and save behavior. Every path except a successful no-save text response fails immediately with the existing max-bytes error when a delivered byte beyond the ceiling is observed, before HTTP status or body classification can supersede it. A successful no-save text response instead retains at most the raw ceiling and sets `fetch_truncated:true` only after positively reading an additional body byte; equality, `Content-Length`, decoding or head omission never imply fetch truncation.
`metadata_only` performs the same guarded GET, redirect validation, final-status, final-URL, and selected-header handling but never acquires or reads a response-body reader; it awaits cancellation of every discarded redirect body and the final body before returning metadata.
Websearch skips final destination URLs (direct or decoded search redirects) with
nonempty userinfo. Omitted hits do not consume the hit limit; retained hits keep
their order, ordinary title/snippet text, and destination query and fragment.
This is result selection, not Webfetch request admission.
The Webfetch invocation's `url` argument is projected for operator display as
described in [Source-owned outbound projection](#source-owned-outbound-projection).
Separately, successful Webfetch result metadata, including Analyst brief-write
metadata, reports the final fetched URL after redirects as `redacted_url`, not
as a raw `url` field. This guarantee is limited to the fetched URL field, not
URL-like text in content, failure data, or save destinations.

A newly produced successful no-save text result has exactly `{kind:'text',redacted_url,status,headers,head,head_utf8_bytes,fetched_text_utf8_bytes,head_complete,fetch_truncated,content_url?}`. `fetched_text_utf8_bytes` counts the full normalized retained text; `head_utf8_bytes` is the actual UTF-8 byte length of `head`, the returned prefix, and cannot exceed the total. Both counts are safe nonnegative integers, and the total is at most 1,000,000 bytes. `head_complete` is true exactly when the head count equals the total; it describes coverage of the retained text, not whether the remote response was cut short. `content_url` is present exactly when the head is incomplete and is the canonical `work:///tmp/stash/webfetch-<positive-decimal-timestamp>-<16-lowercase-hex>.txt` URL. The stash contains the full normalized retained text, not the unfetched remote remainder.

Normalization uses UTF-8 replacement decoding and preserves an initial BOM. At natural EOF, malformed or incomplete terminal input produces U+FFFD. At a positively observed artificial raw ceiling, streaming decode is deliberately not flushed, so an incomplete valid code point bisected by that ceiling is omitted rather than fabricated as U+FFFD. If replacement decoding expands normalized UTF-8 beyond effective `max_bytes`, the operation fails before publication. The head does not split a Unicode scalar.

`max_inline_bytes` defaults to 100,000 and clamps to `1..effective max_bytes`; it limits head UTF-8 bytes and has no line-count limit. The complete canonical settled text success `ToolResult` is at most 1,000,000 UTF-8 bytes. Packing measures actual settlement, chooses the longest scalar-safe prefix fitting both limits (possibly empty for an incomplete result), and fails before publishing a stash when fixed metadata cannot fit. A stash is published only for the admitted incomplete result. Status, selected headers, binary/save/write identities and generic result settlement remain unchanged.

The single-total shape applies to new results in provider input and operator-visible results, and to both executed result representations in the external Analyst MCP service. Previously recorded results are not revalidated against the current Webfetch data schema, normalized or rewritten. Historical observations may still show `redacted_text_utf8_bytes` alongside `fetched_text_utf8_bytes`, with their respective recorded values.

Filesystem write, edit, and preauthorization share one resolved write gate.
Plain, `project:///`, and `system:///` spellings cannot write into the project `.saivage` directory, including redirects through existing ancestor links to missing leaves. `work:///` remains read-only evidence. The narrow filesystem exceptions are `tmp:///` for the exact target's tmp area (without symlink redirects) and [`cardwork:///`](#managed-card-workspace-addresses) for admitted ordinary files in the target card's `public` or named `repos` checkout, under the caller's project root. Neither a native spelling nor a legacy alias carries that authority. Component-safe destination comparison does not block siblings such as `.saivage-other`. Record mutation rules, native source-write admission, exact edit matching, replacement counts and replace-all behavior remain in force. `apply_patch` takes the patch text itself, not a filename or locator for it, and checks its project destinations before effects. A `cardwork:///` address is not a patch destination.

Every leaf uses the coordinator's referenced cleanup timer, above the managed-process TERM grace and post-KILL verification periods in the [exact cleanup timing contract](#exact-cleanup-timing-contract).
Fast settlement clears the timer; timeout does not cancel or retain the leaf.
`App.stop()` resolves an immutable `ShutdownReport` containing only ordered allowlisted `{component, code}` warnings, where code is `closer_failed`, `cleanup_failed`, or `cleanup_timeout`; caught messages, paths, payloads, stacks, and causes are never inspected or exposed.
It never logs or changes exit status.
Process-owning signal/restart/startup adapters log only fixed component and code fields and preserve ordinary behavior.
Public terminal access remains confirmed `restart_server` only with operator authentication; Stop remains available in both auth modes.

### Exact cleanup timing contract

<!-- saivage:value-contract:cleanup-limits:start -->
```text
constant.app-cleanup-leaf-timeout-ms = {"unit":"milliseconds","value":10000}
constant.managed-process-term-grace-ms = {"unit":"milliseconds","value":5000}
constant.managed-process-post-kill-verification-ms = {"unit":"milliseconds","value":2000}
```
<!-- saivage:value-contract:cleanup-limits:end -->

These limits do not impose an output-drain deadline or repair unavailable evidence.
First group-authority loss rejects process waits immediately; cleanup reports failure
without joining that entry's drains, while joining its successfully contained siblings.
The retained failure still blocks successful runtime containment. No wait-timeout
ownership change or automatic retry follows unavailable settlement.

Run, Pause, Resume, and Stop produce no lifecycle-control audit entries.
Unrelated audits remain.

## Lifecycle exclusion and CLI

For `saivage gc-work`, see [options and offline output](#work-gc-cli-and-offline-output),
[exclusion](#work-gc-exclusion) and the [preview procedure](../runbook/work-gc.md).

The lock is process exclusion, not application persistence coordination. A control
client delegates only through a positively verified live record, never through
guessed configuration or offline runtime-state mutation.

Lock observation outcomes are missing, verified live, positively verified dead, indeterminate, and malformed.
Indeterminate includes permission denial, unavailable process-start identity, and observation races.
No outcome authorizes automatic lock deletion or takeover.
After identity admission and successful acquisition of the current process-start identity, lock acquisition creates exactly `.saivage` and then `.saivage/locks` with non-recursive default directory creation.
At either level only `EEXIST` permits an exact `lstat`, and only a real directory is admitted; files, symlinks, and other objects fail.
Bound acquisition rejects a missing project identity before either directory can be created.

Initial project publication permits first publication only after direct proof that all four generated roots are absent.
For existing state, classification requires the exact current-format project card head and selected ordinary snapshot. It does not check record health.
If the project card cannot be read, initialization fails without attempting first publication or probing older layouts.
The decision derives only exact canonical authorities and never enumerates siblings or descendants.

`saivage init` performs pre-acquisition identity selection, exclusive lifecycle-lock publication, missing-only configuration publication, effective configuration/workflow validation, and identity creation/binding before generated-state classification.
On first publication, the runtime prepares the project directories and configured root card session indexes, creates the selected global Analyst index, and completes Git commissioning when configured.
It then publishes the configured bootstrap record's accepted document and selecting head, followed by the project card artifact and selecting head.
New and retained projects both undergo strict admission. A nonempty canonical linked-card projection and compiled workflow/parent-type admission precede strict reads of the required Analyst and admitted-card session indexes. Existing-state admission never creates a missing required index.
Admission reads every configured record on each admitted card. A missing optional head is allowed, but a bootstrap record requires a head selecting a valid accepted document even when a draft is open.
After that final validation succeeds, `init` reports the two outcomes independently: `Project layout initialized at <canonical root>` or `Project layout already exists at <canonical root>`, followed by `Configuration materialized from template <selected name>` or `Existing configuration preserved`. No completion line is emitted before final success.

The first identity read is non-mutating.
A known-unsuccessful exclusive open publishes no new lock; a failure after that open is outcome-unknown and may retain the lock.
After successful acquisition, ordinary failure releases the exact current lock record, whether bootstrap-unbound or bound, but does not roll back completed config, identity, or generated durable effects.
Identity therefore remains if its creation completes but lock binding fails.
Card and authored-record heads and every selected document are strict at consumption; required missing, unreadable, malformed, schema-invalid or identity-mismatched state fails directly without repair. Historical predecessors fail when reached by historical consumption, not by unrelated current reads.
Growing JSONL families (conversation, app log, provider evidence, lazy card execution evidence and project notices) permit ordinary exact consuming owners to truncate only a torn final physical suffix after validating the nonempty complete retained prefix, including ordinary runtime/API/tool reads. GC never truncates. Execution history and project notices add no startup scan. Card/record heads and immutable JSON documents gain no such permission.
If truncation completion cannot be confirmed, the outcome is fatal/unknown and authorizes no follow-up read, retry, repair, or recovery.
Publication uncertainty is fatal, may retain its target and lock, and authorizes no inspection, repair, or rollback; generated-publication failure may retain partial state.
`saivage reset` is the separate explicit stopped-service operation over the four generated roots.
`init --force` does not exist.

The CLI performs exactly one strict token-producing option parse using command-specific definitions.
`init` accepts `--profile` and the four explicit native `--git-*` provisioning options
described in the [configuration guide](../guides/configuration.md); these require
`classic-git` and are singleton/all-or-none. `start` accepts `--host`, `--port`, `--config`,
`--project-root`, `--create-runtime`, `--failed-provider-diagnostics <UUID>`,
`--analyst-mode`, `--analyst-mcp-host`, `--analyst-mcp-port`, `--analyst-mcp-principal` and
`--analyst-mcp-tools`. `repair` requires `--target`, `--backup`, `--report`, with
optional `--discard-card` and `--card-type`; discard/type require a card target,
and type requires discard. Controls, reset and help accept no options.
Unknown, inapplicable, positional, missing-value, and repeated singleton inputs fail before lock or write effects, including equal repetitions and mixed separated/equals spellings.
Server startup receives typed parsed inputs rather than argv.
Start uses those inputs to determine `--create-runtime` intent and to select and canonicalize the project root before acquiring the lifecycle lock.
Under the lock, environment loading runs within terminal cleanup and reuses that canonical pathname without reselecting the root, even when an explicit YAML path points outside the project.
Selection is project root `--project-root` > `SAIVAGE_PROJECT_ROOT` > current working directory; config path `--config` > `SAIVAGE_CONFIG` > `<resolved-project-root>/.saivage/saivage.yaml`; host `--host` > `SAIVAGE_HOST` > selected config `server.host` > `0.0.0.0`; and port `--port` > `SAIVAGE_PORT` > selected config `server.port` > `8080`.
Each chain selects its highest-precedence raw value before validating only that selected value.
This specification is the exact owner of those four startup precedence chains; deployment procedures reference rather than redefine them.
Port `0` requests an OS-selected ephemeral port. After successful startup, `Saivage server listening on http://<host>:<port>` reports the actual bound address and port, not the configured spelling or requested port; IPv6 addresses are bracketed. Observed `0.0.0.0` and `::` binds append exactly ` (wildcard bind; use a reachable host address to connect)`. This identifies binding without promising reachability or dual-stack coverage; the wildcard URL is not a recommended browser destination. The announcement is separate from the published lifecycle-control endpoint authority.
`NODE_ENV`, `LOG_LEVEL`, and `SAIVAGE_API_TOKEN` are independent environment-only inputs.
A set-but-blank `SAIVAGE_API_TOKEN` (empty or whitespace-only) and a token with leading or trailing whitespace each fail startup with a typed environment-load error. Unset is the only authentication-disabled selector, and an accepted token is used verbatim rather than trimmed.
Startup requires the existing project identity needed for bound lock acquisition.
Only after environment validation succeeds may `--create-runtime` invoke the shared initial-runtime publisher after the classifier returns `null`; a returned existing card skips publication.
Both cases then use the same strict startup admission.
Ordinary start never bootstraps and therefore fails immediately when the linked-card projection is empty.
Server start and control-endpoint publication follow.
A configuration or pre-mutation admission failure releases the acquired lock through ordinary cleanup.
`saivage reset` likewise remains identity-bound.

`saivage restart_server` is a delegating client process.
After exact confirmation it submits the request, prints the acknowledged REST result, and returns normally.
The separate live server/service process exits with code 75 only after acknowledgement drives terminal cleanup.
Exit 75 means accepted handoff and completed shutdown; it is not evidence that a process supervisor launched a replacement or that a replacement booted successfully.

CLI status, pause, resume, stop, and restart use only a verified live record's published non-null control endpoint and auth mode.
Null fails exactly `active lifecycle owner; runtime control unavailable`; it never implies a lifecycle phase.
The shared client never reads current YAML, host/port flags, host/port environment, defaults, runtime files, or current process config to select authority.

- missing/dead status succeeds with stopped/no-current-card;
- missing/dead stop succeeds with `contained:false`;
- missing/dead pause/resume fails because no live runtime exists;
- dead additionally reports abandoned-lock manual repair;
- indeterminate/malformed fails closed;
- delegation, authentication, response, and schema failure never falls back.

Published disabled auth omits Authorization.
Published bearer requires a non-blank `SAIVAGE_API_TOKEN` and sends it only as a header; the client rejects empty and whitespace-only values before making a request.
CLI `stop` delegates to REST operation `stop_project`; there is no `stop_project` CLI alias.

## Operator API admission and response contracts

The exact public registry-owned operator REST contracts are `GET /health` and `GET /health/ready`, and the complete registry uses only `GET | POST`.
The public built web SPA, documentation site, and their static assets are HTTP resources outside that registry and its operator-session admission.
These builds belong to the Saivage package, not the managed project's working directory.
`GET /docs` redirects exactly once with status 302 and `Location: /docs/`; `GET /docs/` serves the built documentation landing page.
When the documentation build is absent, documentation paths return 404 rather than web SPA content.
Readiness success is HTTP 200 with `{status:'ready',serverAvailability}`, including when either component status read fails and the failure is caught in the availability check.
The readiness contract separately declares HTTP 500 with `UnexpectedInternalServerErrorSchema`.
The success responses for readiness, `runtime.getState`, `runtime.status`, `runtime.pause`, and `runtime.resume` require concrete `serverAvailability`; omission is a response-contract failure.
All use `ServerAvailabilitySchema`: `generatedAt` and `components` (`api`, `runtime`, `mcp`), with `state`, `source`, `checkedAt`, and optional `diagnostic` (`code`, `summary`) for each component.
The complete state and component-source lists are in the [exact availability vocabulary](#exact-availability-vocabulary).

`GET /health/ready` uses the public projection regardless of the `Authorization` header. A caught component-status failure uses a fixed diagnostic without exception text:

| Failed status read | `state` | `source` | `diagnostic.code` | `diagnostic.summary` |
| --- | --- | --- | --- | --- |
| Runtime | `degraded` | `runtime-application` | `runtime-status-read-failed` | `Runtime status read failed.` |
| MCP | `unknown` | `mcp-manager` | `mcp-status-read-failed` | `MCP status read failed.` |

In successful responses from `runtime.getState`, `runtime.status`, `runtime.pause`, and `runtime.resume`, `serverAvailability` reports those observation failures with the same states, sources, and codes, but retains bounded, whitespace-normalized summaries with path masking.
Null runtime state and stopped runtime status remain valid.

Every `/api/*` operator contract requires operator-session admission through the shared policy and explicitly declares the shared unauthorized response in the [exact shared operator error contracts](#exact-shared-operator-error-contracts).
After routing, and only if inherited hooks such as the server-closing hook have not already ended the request, the matched operator-session route evaluates the policy once in its route-local `onRequest` hook using the routed query.
Ordinary denial sends HTTP 401 with exactly `{"error":"Unauthorized","statusCode":401}` before `preParsing`, body parsing, request-schema validation, or operation work.
Ordinary deployments require bearer authentication.
With `SAIVAGE_API_TOKEN` configured, only the exact bearer header admits the request, and a `token` query parameter causes denial even with a valid bearer header.
Set-but-blank and leading- or trailing-whitespace values fail startup rather than silently disabling authentication or starting a server whose configured token cannot be presented unchanged by the bearer protocol.
Authentication-disabled mode is supported only when deployment-owned external isolation limits exposure to trusted origins. In this mode shared operator-session admission permits headerless requests, but operation-specific requirements still apply: [`runtime.gcWorkStatus`](#online-work-gc-status) returns 403 rather than exposing diagnostics.
Saivage neither establishes nor detects that isolation.
Wildcard CORS remains enabled and is not authentication.
API bearer credentials are accepted only in the `Authorization` header and never in URLs.

The browser client obtains its operator bearer only from a fresh read of the
exact origin's `localStorage` key `saivage_api_token` each time it prepares
authentication headers. It uses any nonempty value unchanged, including
whitespace; empty and absent values supply no bearer. There is no build-time
bearer fallback, and server-side `SAIVAGE_API_TOKEN` does not populate browser
storage. The browser does not infer the server's auth mode and still sends a
nonempty stored value in disabled mode. When present, the browser bearer is sent
only in the `Authorization` header, including on `POST /api/auth/ws-ticket`.
The WebSocket URL carries only the fresh, short-lived ticket as its credential,
not the bearer. Serving the SPA and its assets publicly does not admit the
browser to protected operator APIs.

### Online work GC status

This is not the [POST stream or terminal result](#work-gc-request-and-result).

`runtime.gcWorkStatus` (`GET /api/runtime/gc-work/status`) is a read-only
operator-session contract with no inputs. It requires enabled operator bearer
authentication. A missing, malformed or invalid bearer header, or a `token`
query parameter even with a valid bearer header, returns shared JSON 401
(`{"error":"Unauthorized","statusCode":401}`) in bearer mode. In disabled mode
the route returns fixed JSON 403 before reading
status: `{"error":"Forbidden","message":"Work garbage collection status requires operator authentication."}`.
The declared validation and unexpected internal errors are 400 and 500. This
does not change admission to the initiating POST.

HTTP 200 is JSON with `Cache-Control: no-store`. The strict `WorkGcStatusSchema`
requires one property, `active`, which is null or an exact object with `mode`
(`dry_run` or `delete`), `phase`, `substep`, `elapsed_ms`, `step_elapsed_ms`,
`last_checkpoint_elapsed_ms`, `counters` and nullable `first_global_protection`.
The reporter uses these phase/substep pairs:

| Phase | Substep |
| --- | --- |
| `inventory` | `starting` at reservation, then `enumerating` |
| `settling` | `waiting_for_hold` |
| `retention_marking` | `operational_inputs`, then as reached: `card_projection`, `pending_notification`, `record_listing`, `record_projection`, `execution_workflow_inputs`, `conversation_projection` |
| `selection` | `classifying` |

Projection substeps record the last category started, not a completed read.

Times and counts are nonnegative safe integers. `elapsed_ms` is time since
reservation; `step_elapsed_ms` is time since entry to the current phase/substep
pair, not cumulative across visits to that pair. `last_checkpoint_elapsed_ms`
is the most recent checkpoint's offset from reservation, initially zero.
These are whole milliseconds from one monotonic clock, not wall times. The
observed checkpoint age is `elapsed_ms - last_checkpoint_elapsed_ms`. Owner work
updates the checkpoint; reading only samples the clock and existing state.

The closed `counters` object admits the optional POST counter names from
[Analyst operations and external clients](#analyst-operations-and-external-clients)
plus optional `reference_visits`. Omitted is distinct from measured zero.
`reference_visits` is the cumulative number of visits that passed the initial
cancellation check in `WorkReferences.visit()`, as of the latest published
256-visit batch. It includes matcher and non-matcher work, repeated visits and
visits that find nothing. No partial batch is published at early return or
settlement. It is not a count of distinct references, completed items, matches
or protected files. The snapshot contains no raw project text, paths or identities.

Each accepted online collection has fresh RAM status even without a POST
progress subscriber. A duplicate cannot replace it. Status is independent of
the Supervisor hold and POST delivery: it starts before inventory and can retain
its last checkpoint during cancellation or restoration. A label does not prove
the indicated work is still running. Ordinary settlement clears the status before
terminal delivery; `{"active":null}` means only that no online collection is
currently observed, even while terminal bytes are draining. There is no terminal
cache, offline status or change to the fatal publication boundary. For a POST,
only the initiating stream's valid terminal frame plus EOF establishes its
reported outcome.

### Exact availability vocabulary

<!-- saivage:value-contract:availability-contract:start -->
```text
vocabulary.availability-state = {"members":["available","degraded","idle","unknown"]}
vocabulary.availability-component-source = {"members":["health-check","mcp-manager","runtime-application"]}
```
<!-- saivage:value-contract:availability-contract:end -->

Each registry-backed operator operation has one required status-to-schema response map.
Exact lookup in that map is the sole runtime authority for both status and body.
The browser likewise parses status 200 and every declared non-200 response through the exact operation-and-status schema before use.
A declared non-200 response becomes validated operator error data; an undeclared status, invalid JSON, or a body that fails its declared schema is a contract/protocol failure and never a generic API error.
On server output, an undeclared status or malformed declared body follows the fixed actionable-evidence/opaque-500 path without sending the candidate body or consulting another schema.
Fixed params, query, body, success, nested-row, and error objects are strict; records and explicitly opaque leaves alone remain open.
Runtime validation errors require `{error:'ValidationError',message,issues}` with strict issue rows, unauthorized responses require numeric `statusCode`, and handler-owned variants remain exact status-local schemas rather than a generic API error.
Agent detail/conversation absence is exactly `{error:'Agent session not found'}`, absent LLM exchange is exactly `{error:'llm_exchange_not_found'}`, and the conversation cursor failure is its own exact one-issue 400 variant.
Process observations use `running | exited | failed | killed | unavailable`;
unavailable is evidence/authority loss, not a successful terminal process result.

An admitted request can still fail body decoding before the contract handler is entered. Fastify owns those errors; except for the notice JSON syntax case below, they are not declared operation results and do not become generic operator error data in the browser.
Once Fastify passes the decoded inputs to the handler, `ContractRuntime` validates and transforms the declared params, query, and body before preparing or invoking the operation. Ordinary request-schema rejection returns the declared 400 `ValidationError` with issues, not a Fastify decoding error.
Each request-schema issue has the stable shape `{path, message}`. Ordinarily the path joins the validator's path components with dots and the message is the validator's text, not fixed wording or a serialized native issue.

Only for `notices.broadcast`, both JSON syntax and decoded validation failures
return 400 `ValidationError` with message `Invalid project notice request.`
and one fixed issue. JSON syntax gives path `body`, message `Invalid JSON.`
before handler entry. Decoded rejection gives `query` / `Query parameters are not allowed.`
or `body` / `Invalid notice body.` No input fragments, extra keys or native
parse diagnostics are reflected or logged by these rejection paths.

The early 401 and handler response candidates share exact status-local response validation, contract-violation publication on mismatch, failure normalization, and the ordinary final send. The non-streaming send stays outside the pre-send computation catch.
Publication uncertainty takes immediate fatal precedence, without an ordinary failure log or response. An already-fatal stream bypasses failure normalization.
A handler-phase `WorkGcBusyError` maps to the work-GC busy response under the declared 409 schema when the operation declares one.
Other unexpected nonfatal failures in pre-send computation select the opaque 500 unexpected-internal variant in the [exact shared operator error contracts](#exact-shared-operator-error-contracts) and log only the fixed operation plus `auth_evaluation_failed`, `request_validation_failed`, `handler_failed`, or `response_validation_failed`, with the identity exception below.
Only after complete params, query, and body admission may the declared canonical card or conversation-session identity be copied from parsed params into that log. This scalar is captured before handler invocation without another grammar check; incomplete admission has no failure identity. Exception objects, text, request data, response data, and schema issues are excluded.
Fastify request logs retain request ID, method, host, remote address/port, and the other standard request metadata, but serialize the URL only through the path before the first `?`; routing and query parsing still receive the complete URL.
WebSocket tickets and all other query contents therefore never enter request logs.

Contract violation publication uses the required app-log boundary.
A response mismatch publishes fixed durable `runtime_actionable_error` evidence and emits no event-list WebSocket hint.
Contract handlers receive only pre-send header and raw-finish-hook capabilities, not status/send authority.
Primitive-classified `PublicationOutcomeUnknownError` reaches immediate fatal delivery before Fastify logging or a response.
Ordinary handler failures retain the generic 500 contract.
The separate Analyst mutation runner remains the sole current control-action audit producer.

Doctor is the normal authenticated registry operation `debug.doctor`.
`ContractRuntime` owns its authentication, request/response validation, outer failures, and final response boundary.
Its strict 200 union has exactly one cards check: `ok` contains the passing `cards_loadable` check with `Cards loaded successfully.` and no issues; `issues_found` contains the failing check with `Cards failed to load.` and exactly one error issue with that message.
`issues_found` is reserved for an ordinary card-read failure.
The bounded handler catch first rethrows `PublicationOutcomeUnknownError`; `ContractRuntime` delivers that identical value to the application fatal port before an ordinary diagnostic or response, so publication uncertainty produces no Doctor response.
Content supervision, its scanner configuration, routes, storage lane, and UI are absent.

## Provider observations and diagnostics

Availability, transport observations, canonical exchange metadata and private
request captures have different scopes. None is a complete execution ledger or
provider-delivery receipt.

### Outbound HTTP lifecycle observations

The process operational logger emits continuous `info` metadata at each owned
external fetch dispatch, returned response headers and terminal response handling,
plus the invocation scheduler's actual retry/availability wait boundary. This is
local transport observation, not a logical-turn completion, server-receipt proof,
tool-effect receipt or canonical event. Provider Chat/Responses/Codex, Codex/Copilot
auth refresh, remote HTTP MCP and Websearch/Webfetch are covered. Each retry and
manually dispatched web redirect has a fresh `request_id`; native automatic
redirect hops within provider/auth/MCP fetches are not individually observed.

Closed metadata includes service/purpose/endpoint labels, method, request identity,
monotonic elapsed milliseconds, numeric status, typed outcome/error code and body
disposition. Headers alone are not completion: an HTTP-200 stream can terminate
with `failed`. `consumed`, `not_consumed`, `cancelled_by_policy` and `incomplete`
distinguish complete reading, header-only handling, intentional bounded/metadata
cancellation and unfinished consumption. Policy cancellation is not caller abort.
Terminal completion describes the transport owner's existing handling, not later
evidence, credential or record publication.

Available source session/card/input identity is call-local on provider and agent
tool paths, including agent-requested MCP start/discovery and Analyst record-fetch
preparation. Configured agent names and model identities use SHA-256 references;
canonical card IDs and valid input UUIDs remain identifiable. `invocation_session`
keeps internal-summary execution distinct from its canonical source session.
Legitimate ownerless startup/autostart/reconciliation omit source identity.
URLs/hosts/paths, headers, credentials, payloads, tool
names/arguments/results and raw errors are excluded, not sanitized into log text.

Wait metadata describes the actual selected delay and, where finite, availability
deadline; `waiting_candidate_ref` identifies the wait's selected candidate, not a
guaranteed next dispatch. Eligibility is recomputed after waking, and an available
alternative can run without waiting. A shared availability wait need not have a
preceding request ID. No dispatch is fabricated for admission rejection, reused
tokens, pre-cancelled work or sleeping retries.

These observations are independent of opt-in finite content diagnostics and absent
from app-log/provider evidence, API and UI Debug. There is no new durable family,
replay, heartbeat, request registry, delivery/retention guarantee or crash-terminal
reconstruction. Ordinary sink failure does not change transport results or retry
policy and has no fallback sink. Publication uncertainty remains fatal before any
further observation or cleanup. CLI control HTTP to Saivage, browser API clients,
stdio/subprocess/package traffic and remote peers' own requests are excluded.
See the [operational interpretation](../runbook/diagnosis.md#network-exchange-observations).

### Private failed-provider request diagnostics

`saivage start --failed-provider-diagnostics <UUID>` explicitly enables one finite,
process-local observation; absence disables it. Invalid/duplicate options and use
on another command fail admission. There is no YAML, environment, REST or UI toggle.
After lifecycle exclusion and canonical startup admission, the shared
InvocationService exclusively claims `.saivage/diagnostics/failed-provider-requests/<UUID>/`
and publishes a self-ignoring `.gitignore` (`*` followed by newline) before dumps.
An existing activation disables capture without reading it; a claimed UUID remains
consumed even if setup fails. Automatic restart cannot rearm it.

Capture is failure-only at the shared model transport boundary: non-2xx, terminal
HTTP-200 SSE errors, malformed/truncated responses, Codex body-read failures,
network/inactivity failures and explicit parsed `content_filter` refusals. Auth
refresh, pretransport setup/admission, ordinary success and cancellation produce
no dump. An already-aborted owner signal at capture time also suppresses a dump,
even for an otherwise qualifying `body_read_error`. This gate does not relabel
the failure or suppress ordinary attempt exchange recording. Summary
business-validation failures such as empty prose or `length` do not qualify.
Existing refusal handling, summary recovery, retries, routing and canonical
evidence outcomes are unchanged.
An explicit finish-reason refusal can therefore have a diagnostic while canonical
exchange evidence still says `ok`.

All invocations share 16 qualifying publication-attempt slots within one monotonic
hour of activation, checked at failure completion without a timer. Known failures
and metadata-only records consume slots without refund/retry; success/cancellation
does not. Each JSON publication is at most 8 MiB; raw-body or stored-envelope overflow
produces metadata only (at most 16 KiB), with an explicit reason and no body prefix.

Diagnostics derive only from the exact captured serialized string passed to model
transport, never reconstructed history. Projection changes only the diagnostic copy:
submitted bytes, actual identifiers, canonical evidence and replay are unchanged.
Diagnostics distinguish canonical source session,
actual invocation session (including internal summary), input UUID, purpose and final
zero-based canonical attempt index. Resumed attempts retain their offset; a pinned
attempt uses the actor's actual preceding-attempt count, not pass-local zero. Actual
HTTP status is null until a response is observed; any embedded status is separate.
Structured provider codes are ephemeral, not inferred from error prose.

The private `failed-provider-request-diagnostic` family uses `format_version:7`
and `privacy_policy:failed-provider-request-privacy-5`. Its strict `failure_kind`
enum includes `server_overloaded` and `body_read_error`; a native read code is
not `provider_code`.
It has no runtime reader/index; retained captures remain unconsumed. Its historical
source change is recorded in the format reference, not a current conversation or
shared-envelope version claim. Each document
discloses raw/stored UTF-8 byte counts and SHA-256 hashes,
`exact|reencoded|redacted|omitted` body fidelity: byte identity, serialization-only
change, retained privacy change, or no body, respectively. `reencoded` is true
for a retained changed representation. The stored
hash covers the decoded `stored_body` string, not JSON escaping or the whole file.
Projection explicitly selects Chat or Responses/Codex protocol positions. Native
messages retain role/status and string content or ordered visible content blocks;
text/refusal and function call/result fields retain prose, name and correlation
fields (`call_id`, or Chat call `id` and result `tool_call_id`). In retained
structural strings, including those fields and `type`, `role` and `status` values,
projection replaces all occurrences of the exact nonempty active credential for
the attempt, or blanks the string if replacement still leaves that literal.
Each changed slot adds one to `counts.text_redactions`, regardless of the number
of matches. Unmatched structural strings are unchanged, including IDs that look
like data URLs. Dispatch and omission decisions use the original values. An
affected diagnostic correlation value can change or become empty and is not
guaranteed to identify a call. Native item IDs, annotations (including
citations), unknown items/content and every other native extension are omitted.
Unknown extension keys are not echoed: `_diagnostic_omitted_extensions` is a fixed
aggregate marker. Omitted array subtrees keep their original positions. Each
image block recognized in a native content position becomes one `[OMITTED_IMAGE]`
placeholder without inspecting its descendants.
Root Responses/Codex `conversation` and `previous_response_id` references
and the Codex root `prompt_cache_key` are omitted explicitly.
Outside the explicit protocol and tool-private slots, ordinary JSON member values
are projected recursively regardless of the key. A tool schema property or
application value named `image_url`, `image_data`, `b64_json` or `base64` is not
classified as a native image; `type`, `id`, `file_id` and replay-shaped keys there
likewise have no native authority. Ordinary values can retain sensitive text,
including unprefixed base64. Transport headers, config and auth profiles are not
inputs to capture. Text projection protects the exact nonempty active credential
in owned names and strings before clipping and separately replaces recognized explicit
base64 data URLs with `[OMITTED_DATA_URL]`. If the credential match cannot be
removed from an affected string value, the value is blanked, not dropped. An
affected encoded slot is also blanked if its reserialized string still contains
the match. An ordinary JSON member is dropped if its name cannot be safely
projected or if its changed name collides with an original or already projected
name in the same object.
Native serialized arguments are decoded once and projected by original tool
identity: MCP register/replace applies its private connection rules; Webfetch
applies its URL rule. Unprojectable slots are omitted without raw fallback.
Native Chat tool `content` and Responses/Codex `function_call_output.output`
strings (or the leading `input_text.text` metadata in typed output) likewise
decode their settled object once and reserialize it after ordinary recursive
projection, without the tool-specific argument rules. Other typed blocks
project as content. Invalid metadata is omitted; unidentifiable framing omits
the output. Ordinary JSON-looking prose is not decoded.
`private_replay` counts each wholly omitted native subtree or extension/reference field
once (an annotations array is one field). `images` counts only omitted native image
blocks, once per block; `data_urls` separately counts explicit data-URL
substitutions made during body projection. These are counts of projection effects,
not image discovery or evidence that the body is safe to share.
`tool_arguments_reencoded` and `tool_results_reencoded` count successful
slot serialization separately from `unprojectable_tool_arguments`,
`unprojectable_tool_results` and actual `text_redactions`. Projection counts
are retained if the envelope cap later omits the body; larger retained ordinary
values can make the envelope exceed that cap. No body projection runs for
raw-body overflow. Earlier captures remain untouched and unconsumed under their
own contracts, without conversion, scan or disposal; they can still contain
values that the current projection would redact.
Neither hashes nor transport submission prove provider receipt or a replayable request.

Known diagnostic preparation/prepublication failures emit only fixed local notices
and preserve the original provider outcome. Publication uncertainty remains fatal
before warnings, settlement, retry or cleanup, even under racing cancellation.
No diagnostic body, snippet, hash or dynamic error enters logs/API/UI/evidence.
Files omits/refuses the diagnostic namespace and aliases before directory/content/
image inspection. There is no inspector/export/replay, retention scan or cleanup;
explicit activations accumulate and diagnostics remain outside reset's four roots.

## Direct file persistence

Durable authority is the exact selected file graph, not a directory inventory.
Current operations validate what they consume; historical traversal validates each
reached predecessor. Required publication/layout and strict consumption scopes
are separate from backup, repair or adoption procedures.

Saivage durable state uses direct synchronous named file functions.
Card heads select immutable ordinary/tombstone predecessor documents and current-only
mailbox pointers; record heads select accepted predecessors and the current draft.
[Card history and publication](#card-history-membership-and-publication) owns exact
paths/order. Only head selection grants current authority. Current consumption
certifies no unconsumed historical predecessor.
Conversation indexes and indexed segments remain their separate durable authority. Conversation append strictly consumes current history and admits incoming row schemas, session identity, and batch IDs, without a second current-plus-candidate full semantic fold. Record mutations likewise retain current consumption and explicit operation admission, not a second prospective history fold. Full semantics are enforced at consumption.
Every exact consuming owner of app-log, provider-evidence and current-conversation JSONL validates the complete retained prefix before discarding an identifiable unterminated final physical suffix. A present empty file or a file without a complete prefix fails unchanged. The suffix may include interrupted UTF-8 or parseable JSON without its terminating newline; every complete malformed envelope, blank line, unsupported format, invalid row, identity/transition/duplicate-ID error, or independent row-policy hash mismatch prevents truncation and remains present. The owner truncates the exact file to the validated byte offset, fsyncs, closes once, and returns that already validated projection without rereading. Open failure is ordinary; failure from truncation onward is publication-unknown and fatal before any follow-up effect. This applies at ordinary API/tool use as well as existing selected startup consumption, not through a sweep or repair command. Card/record heads and immutable JSON documents gain no truncation permission.
The shared conversation loader applies this rule to the indexed current version even when selected through a historical route. Older indexed segments are immutable strict reads: an unterminated historical segment is unavailable without mutation. Indexes, identity, configuration, process text logs, unlinked namespaces, and temporary files gain no truncation permission.
First-segment and compaction publication use the shared first-envelope publisher: one `lstat` of the exact selected segment refuses every present object, including a dangling symlink, without inspecting it; only `ENOENT` admits publication. One fresh UUID same-directory temporary is exclusively opened, written/fsynced/closed, renamed to the exact segment, then its parent is opened/fsynced/closed. Successful segment directory synchronization precedes a separate cumulative-index replacement with its own fresh temporary; only successful index publication grants discoverability and permits freshness hints. Target admission, temporary allocation/open/write/zero-progress/fsync/close failures retain their ordinary exact errors. The segment rename attempt and every subsequent parent-sync failure are publication-outcome-unknown and reach the existing fatal boundary unchanged; index replacement retains the same phase distinction. Every failure ends that publication attempt immediately, without follow-up read, close-after-failure, retry, cleanup, or reconciliation. An unindexed allocation remains ignored forever. These ordered publications are not a transaction and provide no crash-loss guarantee. The publication alignment alone changes neither the current format nor adoption requirements for independently incompatible cutovers.

Restart uses the same publication sequence. Ordinary genesis is segment 1;
later segments are compacted or restarted. Only non-root card sessions admit
`{kind:'restarted',source_version,source_filename}` linked to the exact
immediate catalog predecessor. The new ordinal is N+1 with fresh entry,
filename and genesis UUIDs and one timestamp. The first envelope contains
only `restarted_segment_genesis` with `source:{version,filename}` and
`retained:{protectedPrompts,requiredModelFacts}` alongside its identity and
time. Later appends are separate. Index replacement preserves creation time
and earlier entries, maintaining the exact previous slot. Only the target
conversation gets a change hint, with null physical visible ID. A known
failure can leave previous-slot changes or an ignored unindexed segment.
Publication uncertainty is fatal before any follow-up, including cleanup,
reporting or halt. Losing a hint or parent receipt cannot reverse selection.

Conversation current/previous index, ordinary/compacted/restarted genesis, and segment envelope all use strict format 17, including empty indexes and historical selections in every profile. It includes the nested refusal marker version 3 and retains the format-14 process-head interpretation used at primary composition. Earlier or mixed formats are rejected, not migrated. GC projects only its existing required current selections; repair uses only its existing exact previous/indexed-predecessor scope. Compaction has no source/group/summary/protected-list/continuation/retained-row digests, prior-history attestations, serialized group inventory, or accumulated disposition counters; the entire original `retained_rows` metadata is absent. Structurally and semantically valid edits to summary or retained content are not detected by a compaction checksum. This introduces no replacement integrity guarantee.
Canonical JSON still recursively orders object keys by JavaScript string/code-unit comparison, preserves array order and ordinary JSON.stringify behavior including numeric integer-index enumeration, and performs no Unicode normalization or locale collation. Shared synchronous browser-safe SHA-256 and canonical-value hashing remain for independent contracts: tool-row `template_sha256`, `call_policy_sha256`, `result_content_sha256` and settled evidence; per-block replacement/evidence and orientation hashes; admitted request bytes/hash and capability/recovery bindings; identity generation, card/record artifacts, tool observations, MCP revisions, and external backup fingerprints. Their exact inputs and validation remain unchanged.
Complete malformed or invalid canonical data remains unchanged and fails.
There are no repositories, caches, queues, registries, transactions, scans, orphan adoption, or compatibility readers. Only explicit exact-canonical-path repair/wholesale own-root attic moves described above are permitted; normal orphan handling remains forbidden.

The application log `.saivage/logs/app.jsonl` contains event, control-action and
body-free external-tool-call rows under the [exact app-log vocabularies](#exact-app-log-vocabularies).
Identity and time exist only in each lane payload. Error membership is explicitly `runtime_diagnostic`, `runtime_actionable_error`, and failed `mcp_tool_invocation`; informational `operator_runtime_control` rows, including rejections, are not Errors.
The writer's sole boundary accepts the project root, lane, and synchronous preparation closure.
It first performs identity/time construction, source-owned outbound or audit projection, authoritative validation, and serialization.
It then reads exact bytes for tail admission: on a clean newline-terminated stream only the final envelope is validated, without a whole-history uniqueness preflight. A torn tail instead requires the owner's full retained-prefix semantic validation and permitted truncation before append; present empty or no-prefix files fail unchanged. A missing target is admissible.
For both the app log and provider evidence, UTF-8 decoding consumes a single byte order mark as a signature only at file offset zero. A mark before a later complete envelope's JSON makes that envelope malformed. The owner rejects it when consumed, including when tail admission checks the final envelope before append.
Explicit reads validate the complete app-log sequence, including external receipts,
before optional lane filtering. Duplicate logical IDs across all row types fail
complete reads/startup; append has no full duplicate preflight. There is no cross-file
or global logical-ID certification.
Missing app-log state yields empty results. A present empty/no-prefix file or invalid complete consumed data fails the whole explicit read (HTTP 500 on the operator HTTP surface), returns no salvaged valid prefix, and leaves bytes unchanged. The validated torn-tail exception described above applies: only an identifiable unterminated final physical suffix after a fully validated complete retained prefix is truncated, and the read returns that already validated projection without rereading.
After admission the JSONL owner directly opens the exact target with ordinary `O_WRONLY | O_APPEND`, without descriptor or physical-ancestor proofs. Append-open `ENOENT` alone selects one first-publication attempt. App-log-local mkdir establishes `.saivage` and `logs`, tolerating only `EEXIST`; subsequent exact use decides usability without a post-EEXIST directory proof. Provider evidence requires an established session directory. Lazy Oversight conversation establishment retains owner-local mkdir with the same EEXIST rule. First publication refuses every existing exact target, rather than overwriting it. All other errors propagate; previously consumed current-segment append targets must still exist.

### Established conversation and card-owner directories

An established conversation consists of its deterministic session root, `index.json`, and `versions/`. Card-session roots are `<card namespace>/conversations/<agent-name>/`; global-session roots are `.saivage/agents/conversations/<agent-name>/`. Establishment creates the root and `versions/` before publishing the index. An existing index implies that both directories belong to established state even when `versions: []`, `current_version: null`, and `current_filename: null`: an empty catalog means no current segment, not absence of its publication parent.

Initial card publication establishes sessions for the distinct card-scoped node agents in that card type's compiled workflow, not a fixed list of role names. Initial runtime publication additionally establishes the selected global Analyst conversation. The same layout requirement applies to selected global Oversight once an actual check establishes it; a never-established Oversight conversation remains legitimately absent. Required Analyst/card indexes remain required, and directories alone do not establish session identity or authorize discovering sessions.

Each card's fixed initial owner layout includes `conversations/`, `card-history/`, `mailbox/`, `records/`, and `records/accepted/` beneath its exact namespace, together with those configured session roots and their `versions/` directories. The mailbox is initially empty, and not-yet-used sessions have empty `versions/` directories; bootstrap history and accepted records populate their own parents. Optional record heads and provider-evidence files remain absent until their respective producers publish them. `children/` is created on child allocation, not unconditionally at card bootstrap. Never-established Oversight, `logs/`, process-output/stash trees, and arbitrary work descendants are likewise not fixed bootstrap requirements. A complete four-root reconstruction boundary is a replacement scope, not a requirement to precreate all four roots or every possible descendant in a fresh runtime.

This is a producer layout requirement, not a runtime admission guarantee. Empty-index reads and startup can succeed without accessing `versions/`; file-content validation and readiness do not certify every future publication parent. First-segment and successor publication rely on the established directory and fail at actual use if it is missing. No directory sweep, append-time mkdir, automatic repair, stronger startup rejection, remembered admission, or storage coordination follows from this requirement.

### Provider-reported token usage

Successful parsed attempts may retain strict `token_usage` with five optional nonnegative integer provider facts: `prompt_tokens`, `completion_tokens`, `total_tokens`, `cached_input_tokens`, and `reasoning_output_tokens`. Chat maps prompt/completion/total directly, plus `prompt_tokens_details.cached_tokens` and `completion_tokens_details.reasoning_tokens`. Responses and Codex map `input_tokens` to prompt, `output_tokens` to completion, total directly, plus `input_tokens_details.cached_tokens` and `output_tokens_details.reasoning_tokens`. Codex consumes only the first accepted terminal `response.completed.response.usage`, never stream deltas. Unknown external members are ignored; malformed consumed containers/counts fail with safe path-only parse errors. Absent/null supported wire values are unknown and omitted; explicit zero is retained. No total is derived. Standard cached input is included in input, and reasoning output in output: these subsets are not additive counters, and no cross-field accounting equality is enforced.

Usage belongs to each successfully parsed HTTP/provider attempt, including tool calls, later local model issues, and internal summaries. Retries/failovers retain separate existing rows, not a turn roll-up. Failed HTTP, noncompleted Responses, truncated Codex, pre-provider failures, and abandoned/stale actor completions gain no usage retention. This loss-tolerant observation is not billing, estimation, complete accounting, or proof that every charged operation was retained; usage extraction itself changes neither publication timing nor request/cache identity. Codex owner-session affinity is a separate request contract below.

### Exact app-log vocabularies

<!-- saivage:value-contract:app-log-contract:start -->
```text
vocabulary.app-log-type = {"members":["control_action","event","external_tool_call"]}
vocabulary.logged-event-kind = {"members":["mcp_tool_invocation","operator_runtime_control","runtime_actionable_error","runtime_diagnostic"]}
```
<!-- saivage:value-contract:app-log-contract:end -->

Provider evidence instead belongs to the existing canonical conversation owner: a card session uses `<card namespace>/conversations/<agent name>/provider-exchange.jsonl`; a global session uses `.saivage/agents/conversations/<agent name>/provider-exchange.jsonl`. The path is derived from the parsed canonical session ID, not discovered from siblings or cataloged in the conversation index. The optional file uses shared strict version-2 growing envelopes with `provider_exchange` rows, retaining ordinary exchanges and internal-summary attempts across every segment of that source session. Reads and tail admission follow the app log's UTF-8 signature rule above. Exact missing evidence means no exchanges; a present empty/no-prefix file, invalid retained UTF-8, malformed or unsupported complete envelope, invalid row, wrong owner/lane, or repeated derived logical ID fails unchanged. A torn final suffix is discarded only after the complete retained prefix passes those checks. A row must belong to the owner or to its one derived internal summary ID. Duplicate checks are per physical provider stream and separately across all app-log row types; app-log IDs need not be disjoint from evidence IDs in another file. Evidence publication uses exact-byte owner-specific tail admission and one first publication in the already existing conversation root if missing; it creates no session/index, retries no uncertain write, and adds no conversation/evidence atomicity or completeness guarantee. Neither startup admission nor an earlier read authorizes later writes.

The exact Agent latest-exchange request first admits the selected card/global session and its conversation catalog, then strictly reads only that session's full evidence file; it neither reads the app log nor builds an all-session map. Only primary rows compete: greatest timestamp, then greatest attempt index, with the earlier physical row winning an exact tie. Internal-summary rows are validated but never selected as the ordinary latest exchange. Missing or summary-only evidence yields no exchange under the existing route behavior. Event/error/control queries continue to strictly read the entire event/control app stream before filtering; their cost may grow independently. A different session's corruption no longer breaks this exact evidence request, but the selected stream must always validate completely.

A primary failure can be latest during a retry wait, before any terminal conversation output exists. Each refresh still reads the full stream. Version-2 rows retain their stored links, including multiple links on older inputs. A null link means only that this row has no link; readers neither infer a terminal outcome nor reconstruct missing links.

Append-open failures occur before any descriptor exists and remain exact ordinary errors; only exact `ENOENT` yields the growing-file owner's `missing` selection result.
After the first canonical write begins, any write, zero-progress, fsync, or close failure becomes `PublicationOutcomeUnknownError`; no second close or operation follows.
Preparation, validation, serialization, tail admission, and directory failures remain ordinary.
Once the shared signal exists, no catch may convert it into a failed tool/model/card result or perform a read, retry, append, fallback, later provider attempt, diagnostic, settlement, or hint.

Inner catches preserve the identical publication-unknown object before local
classification. The first CardProcess, Analyst, server or boot boundary delivers it
to the nonreturning fatal port before Supervisor halt, status mutation, child
settlement or cleanup. Fastify emits no replacement evidence or HTTP cause. The
fatal stderr line may include the captured direct-syscall cause as specified below.
Ordinary non-publication failures retain their separate Supervisor halt and exact
structural-child interruption/join policy. Observation-only sockets invoke no durable owner.

Successful owners call narrow SyncHub effects directly.
Conversation publication emits `conversationChanged({session_id,segment_id,segment_version,visible_message_id})` only after confirmed append/index commit. Browser tails append only within the same session and exact segment ID/version; a different identity replaces/refetches the baseline, including when the visible cursor did not change. Existing request/connection epochs still fence superseded completions.
Pending conversation hints coalesce in accepted arrival order; numeric versions
are not monotonic freshness. Lower versions and new UUIDs at reused ordinals still
replace/refetch the exact baseline.
The browser separates inherited notices from physical entries on every accepted
page, using a complete read rather than a notice-only cursor and rebasing once
without a cursor on segment change (409). A current reader can prepend one
verified predecessor at a time for display. It shows a replacement and later
appends immediately, independent of any earlier-history read. A join requires
the same session, exact source ordinal and UUID. For a restart, there is no
overlap: include all physical public source entries, possibly none, then the
restart boundary. For compaction require the covered-through row and
an exact ordered match of the remaining public suffix to the carried prefix.
Show the newest copy once, then the compaction boundary before later appends.
An unverifiable join cannot substitute other history or change the live cursor.

Every known-successful first card conversation also emits a membership reconciliation hint; first global publication emits a global-session hint.
Failed or publication-unknown writes emit no hint.
Runtime, card, membership, conversation, and exchange effects remain lossy, non-throwing, debounced, and socket-only.

One stateless `EventQueryService` owns event/error queries for the authenticated operator API and Analyst tools.
Every operation performs exactly one complete strict read of the event lane before filtering and slicing.
`GET /api/events` is the singular operator event collection, consumed by both Analyst tools and the operator UI: it accepts exact event kind, optional goal/card, nonnegative safe-integer offset, positive safe-integer limit through 1000, and `selection:'oldest_page'|'newest_tail'`; defaults are oldest page, offset 0, limit 50, while newest-tail forbids nonzero offset and preserves chronological physical order.
`total` is the filtered count before slicing.
`GET /api/debug/errors` returns the complete event-derived error projection and is the System Errors section's only event-derived input; the UI's broader event reading goes through `GET /api/events`.
There is no Debug Timeline, `/api/debug/timeline`, dedicated error lane, ErrorLog, session filter, or `since` filter.
The ordinary Cockpit conversation reader has a separate browser-local **Activation entries** index over already returned public system/activity `activation_open` rows. A marker records entry publication and prepared evidence, not a successful provider call, current liveness, completion, duration, or delivery of its named node instructions. The index preserves physical source order and recorded session, marker, input, configured agent, optional card, and time identities. Activity-only marker rounds remain rendered transcript anchors. Coverage is only the accepted current segment or one explicitly selected indexed segment; an empty index means **No activation markers retained in this segment**, not never activated. Compacted inherited-open-round context is not another entry and supplies no fabricated timestamp or location. The index neither searches predecessors nor includes markers from prepended history. It adds no cross-session merge, durable index or activation API. The identity-resolved Analyst inspector exception is unchanged and is outside this ordinary-reader coverage.

`/agents/:id` accepts optional `segment=<positive safe integer>` and `entry=<opaque row ID>`. Segment query syntax is a scalar decimal string matching `[1-9][0-9]*` whose numeric value is safe; absence selects current, while malformed selection is explicitly invalid and makes no version-content request. An explicit version selects that ordinal in the present catalog even when equal to current; Card Evidence and activation links retain that number. Catalog and content responses preserve immutable `entry_id`; ordinal navigation alone does not promise an old incarnation after rollback/recompaction. An entry target is any nonempty scalar router-decoded string, preserved verbatim without trimming, normalization, prefix parsing, or extra decoding; missing, empty, or nonscalar values supply no target. Router-built links preserve composite marker IDs and ordinary UUID rows under this one rule. Unknown entries are missing only in the successfully accepted selected/current segment. Missing segment, failed read, and missing entry are distinct; reload, same-session changes and Back preserve ordinal selection. Explicit selection isolates one segment without following or prepending. An entry-only target checks the current segment, including inherited notices, immediately on replacement. Supplemental history neither supplies a missing target nor retriggers navigation.

The activation index is initially closed with **Activation entries · N** summary and
coverage inside; malformed-marker
warnings remain visible outside. Marker existence remains visible in the transcript as
**Activation entry recorded**. A prepared marker shows its recorded time even when
all disclosures are closed; raw provenance (including identities and time) and JSON
are available by opening **Recorded activation details**.
Provider **Technical details** is also initially closed/lazy and remains latest recorded
session exchange, not selected historical evidence. `model_repair` presents an instruction,
not achieved repair; `model_recovered` presents interrupted activation/effects uncertainty,
not success. These separate source-position diagnostics reveal full safe bodies on exact
targeting and change no recovery effects or persistence.

### Direct runtime-control evidence

Direct operator transport handlers append one `operator_runtime_control` event at each known-return or explicit handler-rejection branch, with ordinary event ID/time, `actor:'operator'`, `surface:'operator_api'`, and one strict operation-discriminated `result`:

| `result.operation` | Bounded recorded result |
| --- | --- |
| `pause_runtime`, `resume_runtime` | `outcome:'returned'`, `runtime_status` from the already built status response |
| `stop_project` | `outcome:'returned'`, `status:'stopped'`, exact returned `contained` boolean |
| `restart_server` | `outcome:'restart_scheduled'` after scheduling returns |
| `pause_runtime`, `resume_runtime`, `stop_project` body rejection | `outcome:'rejected'`, `reason:'body_not_allowed'` |
| `restart_server` capability denial | `outcome:'rejected'`, `reason:'restart_unavailable'` |

These global events contain no synthetic card/session association, request body, credentials, headers, arbitrary error, or runtime snapshot. Delegated CLI requests reaching these handlers are included without distinct client attribution. There is no direct Run handler. Status reads, authentication/routing/schema rejection before handler entry, thrown runtime failures, and transport loss have no promised row. Analyst tool controls, Analyst restart confirmation, Planner operations, startup recovery, and internal transitions create no duplicate events here; their respective conversation/lifecycle evidence remains separate.

Publication is one post-effect append attempt immediately before returning the existing response, not a transaction. Its timestamp is observation/publication time, not command duration. A returned `pausing` is not paused; `contained:false` is not newly contained. Known append failure propagates without another event, reread, retry, rollback, or undo: the principal effect may already have occurred. Publication uncertainty reaches the fatal boundary unchanged before any follow-up. Missing evidence or HTTP failure never authorizes repeating a command. Restart ordering is schedule, event append, finish-acknowledgement installation, then response; failed append installs no acknowledgement. **Restart scheduled** proves neither acknowledged shutdown, exit 75, replacement startup, nor readiness.

The event discriminator has its historical incompatible-adoption record in the
format reference. Runtime remains strict: no converter, mixed versions or
binary-only rollback. Source implementation authorizes no instance deployment,
reset or external migration.

Authenticated `GET /api/workflows/:cardType/presentation` (`workflows.presentation`) supplies compact structural facts for one installed card type from the immutable startup artifact, with no file reads or all-types projection. Its strict response is `{card_type,nodes:[{node_id,purpose,execution,initialize_records,output_record}],entries:[{entry,node_id}],edges:[{source_node_id,outcome,route_id,test,condition,target}],terminals:[{terminal}],records:[{name,bootstrap,initialization}]}`. Each node requires `purpose` (`product` or `git-correction`). Execution is `{kind:'agent',agent_name}` or `{kind:'action',action,contract_version,provider:{kind,name}}`; `output_record` is the exact bound name or null, tests are nullable typed route tests, initializer declarations nullable format1/template objects. Entry, condition, terminal enums and targets match Debug Graphs. The compact projection includes generated runtime transitions but omits Debug Graphs' per-edge `runtime_owned` flag. Unknown installed type returns HTTP 404 `{error:'workflow_type_not_found',card_type}`. Prompt declarations/bodies/paths, globals, agent model/provider bindings, tools, capabilities, secrets and runtime position are absent. Action provenance identifies the compiled operation, not an agent route. This is presentation evidence, not another workflow authority; System retains richer Debug Graphs.

Authenticated `GET /api/debug/graphs` returns one strict graph projection for each canonical card type in canonical order.
Its sole source is the immutable runtime workflow artifact compiled and bound during startup: the handler reads no configuration, prompt file, or runtime-state file.
Global and card-agent model projections include `reasoning_effort` only when the
compiled route declares it. This includes the external-only Analyst declaration
with empty candidates. The field is neither an inherited capability nor a
record of an attempt. In contrast, `GET /api/config`, `show_config` and the
selected configuration preview expose the fresh saved declaration with their
usual omissions and redaction.
`config.get` and `show_config` preserve the optional card-agent
`project_descendant_delivery` in that saved configuration. Debug Graphs
instead reports startup `descendant_context.delivery: on_demand` only where
compiled. Omission within a context means inventory; null means no context.
Neither projection includes the private snapshot.
The response includes selected global agents separately, with exact session identity, safe static declaration/source, model route/candidates, skills and tools. Card graphs expose notification recipient, children, record/initializer definitions, lifecycle entries, discriminated agent/action nodes, requirements, descendant context, outcome/case routes, cycles, terminal exports/promotion and all three terminals. Only agent nodes expose safe prompts, model routes/candidates (no accounts), tools and record capabilities. Actions expose exact operation/version/provider, never fake agent bindings or private configuration. Configured routes retain semantic outcome, route ID, nullable typed test, `runtime_owned:false` and `condition:default|pending_notifications`. Runtime terminal edges use `execution:failed|execution:blocked`, `runtime_owned:true`, default condition and terminal targets. Runtime `notification:interrupt` edges target STOPPED's configured agent node, not a terminal; they expose its safe entry declaration, empty exports and null promotion. Runtime terminal edges have null prompt, empty exports and null promotion. Prompt declarations expose reference/compactable/legal optional compaction_key, never bodies/paths. Projection comes from startup compilation, not runtime history.
Prompt bodies and paths, credentials, auth profiles, provider accounts/secrets, MCP schemas/descriptions, and mutable workflow position are not part of the contract.
The complete response is validated before egress.
Restart-only `reconfigure` may change next-start configuration, but this projection remains unchanged until a fresh server startup compiles and binds a replacement artifact.

 Every invocation admitted to the audited Analyst mutation runner makes exactly one control-action append attempt.
Operation-owned current-admission or application/domain denial records `denied`; a returned failure or thrown preparation/readiness/application failure records `error`; and a returned success records `ok`.
Safety class is audit classification metadata rather than an admission rule.
The active application/operation owner's abort signal is checked before the owner mutation, not after its return. A pre-owner-call disposal abort prevents mutation; cancellation arriving during an entered operation cannot discard its returned known effect, and returned success audits `ok`. There is no post-return cancellation/readiness assertion, replay, or undo.
Non-record Analyst `write` and `edit` use this runner with ordinary runtime cancellation and no intervention readiness, including while running. Record paths retain their separate record authority/readiness and action names. Write content and old/new edit text are excluded from audit parameter summaries; path and replace-all metadata remain. This bounded coverage does not audit every filesystem effect: shell commands, `apply_patch`, and non-record Webfetch saves remain outside it. An audit publication failure after a file effect never retries, rereads, reverses, or re-executes the write.
Control-action append failure propagates directly without read, retry, repair, or a second append attempt.
This Analyst settlement runner is the only current production control-action producer.
`/api/control-actions` strictly validates the complete stream before optional `card_id` and `since` narrowing and newest-first sorting; it applies no actor or validity filtering.
Valid historical rows, including rows whose actor is `planner`, remain readable through the normal public projection.

Agent identity is configuration-defined.
Each `agents.<name>.model_route` references one `models.routes` entry; temperature and maximum output tokens belong to that route.
Routes select either direct candidates or one profile. Both forms accept optional
`reasoning_effort`: exactly `low`, `medium`, `high`, `xhigh` or `max`, with no
default, coercion or disable value. Agents sharing a route share the override;
different routes can request different levels from the same candidate. All seven
fresh bundles omit it.
Skill targets are exact configured names and require the target agent's declared skill capability.
No role enum or role-indexed routing remains.

Replacement and first publication use one fresh random UUID same-directory temp opened exactly once with `O_CREAT | O_EXCL | O_WRONLY`, then write/fsync/rename/parent-fsync.
Before first publication, the owner calls `lstat` on the exact target exactly once and ignores a successful result: every existing path object is already published.
Only `ENOENT` from that call permits exactly one replacement attempt; every other error propagates.
Temporary-path collisions and failures propagate without retry or cleanup.
Child candidate claiming is the narrow exception: only candidate-namespace `mkdir` `EEXIST` advances to the next deterministic segment, without inspecting that path.
Crash-left noncanonical files and incomplete card namespaces are silently ignored forever.
Canonical readers derive exact paths from committed identities and references, validate each consumed head, document, or remaining stream, and never discover card, tombstone, record version, session, or temporary artifacts from directory entries.
Complete malformed canonical state fails.

All creation uses ordinary Node defaults under process umask with no mode arguments, chmod, mode probing, or repair.
The shared growing-JSONL byte reader performs a plain exact read; only initial read `ENOENT` classifies missing. Format owners parse and fully validate retained semantics outside that missing catch, then may truncate only a proven torn final suffix under the uniform consumption rule. Complete corruption and empty/no-prefix files fail unchanged.
App-log initialization delegates to its ordinary consuming read and admits exact missing `app.jsonl` as absent without creation.
Agent inventory, card-session inventory, and exact summary detail instead use canonical conversation index metadata, while complete transcript and bounded tool reads validate the complete current segment through the conversation owner.

Public OpenAI Responses and OpenAI Codex are separate provider contracts: public OpenAI uses its configured API-key credential, while Codex uses an `openai-codex-backend` OAuth auth profile; neither credential form aliases the other.
Auth profile refresh uses strict direct reads and optimistic whole-file replacement.
The original invocation signal is checked after response/body awaits and immediately before the synchronous latest-file reread and replacement.
Each OpenAI Codex and GitHub Copilot refresh HTTP request has its own fixed 120,000-ms inactivity window, armed before fetch and renewed by nonempty successful-response body byte chunks, not headers. It ends before auth-file reread/replacement and before any subsequent provider request starts its fresh window.
Refresh fetch rejection or inactivity timeout, including silence during successful-status body consumption, is `server_transient` with status `0`; owner cancellation retains its exact reason instead. Refresh HTTP 408 or 5xx is `server_transient` with the actual status.
Refresh HTTP 429 is instead a typed `rate_limit` with actual status `429`, using the unchanged shared HTTP Retry-After parser for seconds/date timing; no response body or other OAuth rate-limit hints are consumed.
These thrown failures occur before wire derivation, recorder creation, and provider request: no stale-token provider request or synthetic provider exchange/401 is created, and the failed refresh performs no auth replacement. With no actual provider exchanges, the invocation failure is `pre_provider`.
All non-OK refresh decisions finish at headers without consuming the body or retaining an inactivity timer into recovery waits. HTTP 4xx other than 408 and 429 and malformed complete successful responses return null, retaining the previous token; ordinary non-timeout body-read failures retain that fallback, but inactivity timeout and owner abort cannot become malformed-response fallback. The subsequent real provider response remains authoritative for ordinary final-auth handling.
The unchanged admitted-attempt budget and standard cooling apply to a refresh transient.
Refresh 429 uses the existing candidate-local `BLOCKED_UNTIL` rate-limit policy: positive parsed Retry-After timing determines the deadline, while absent, declined, or zero timing retains the fallback of at least 60 seconds. Healthy admitted alternatives remain immediately eligible; otherwise existing finite rate-limit waits, unavailability deadlines, and failure ceilings bound retry/failover. Refresh owns no wait, success or immediate retry is not guaranteed, and pinned refresh failures retain no recovery. OAuth refresh does not inspect overload bodies or grant overload authority.
An exhausted invocation record is excluded from the final candidate-availability wait scan and cannot reopen when its process-local cooling entry expires; with no viable alternative, the fourth failed admission terminates immediately as a pre-provider failure with no provider exchanges.
An available untried admitted alternative is selected before waiting for a standard-cooling retry. Refresh never starts a model outage streak. Cooling remains process-local advice for other or future invocations.
Concurrent refresh is last-completed-write-wins with accepted credential-loss risk and no revision, CAS, lock, or merge. A failed 429 refresh writes nothing, but an independently successful concurrent refresh may still replace the auth file.

## Provider context and preparation

Preparation freezes one invocation's instruction/tool/context authority before
provider dispatch. Exact local admission, provider-reported context recovery and
content-policy handling are separate decisions. Compaction may lose narrative but
cannot waive requirements or replay already settled effects.

Ordinary and corrective replacement-summary instructions share one historical-scope
direction: status, grants and restrictions describe only inherited history and the
currently supplied labeled source byte ranges. Preserve attribution, scope,
subsequent changes and uncertainty; later supplied source may supersede earlier
decisions without expiring unsuperseded obligations. Neither unseen split-source
portions nor the retained tail have been consumed by a fold. Prepared orientation
is not historical evidence and implies no later completion or permission.

### Compaction settings

Compaction is mandatory for a bootable server.
Configuration requires literal `enabled: true`, finite `context_utilization_fraction` `U` with `0 < U <= 1` (default `0.80`), `trigger_fraction` `T` (default `0.90`), `tail_fraction` `F` (default `0.25`) with `0 <= F <= T`, and a strict structured `summarizer_candidate` with exact non-empty `provider` and `model` plus required nullable `account`. Removed absolute-budget and completion-reserve keys are invalid.
Omission, false, incomplete or malformed fields, and a candidate not emitted by the configured Provider Registry fail startup.
`account: null` is the implicit provider account; explicit `_implicit` and `_` are exact distinct names, and slash-bearing model IDs are preserved without parsing.
Registry membership is exact and has no role routing, equivalent, failover, credential probe, or network fallback.
`/api/providers` exposes a strict Registry-backed summary with ordered models and candidates, effective capability axes for every model, and exact `HEALTHY`, `BLOCKED_UNTIL`, and `COOLING` availability variants; each `capabilitiesByModel` value is the provider/model default plus the implicit-account override from `getEffectiveCapabilities(model, null)`, not an aggregate or any explicit account's effective projection.
Explicit account identities remain separate candidate availability entries.
The projection never uses or leaks an internal implicit-account sentinel or transport `baseUrl`.
Blocked and cooling records carry positive finite `untilMs` deadlines, while healthy records carry no deadline.
These are recorded states: expiry changes current `isAvailable` eligibility and `availableCandidateCount` without rewriting the recorded variant, and all availability resets on process restart.
Numeric Retry-After metadata participates only when unit conversion and rounding yield finite nonnegative milliseconds; declined metadata leaves existing failure classification and rate-limit fallback behavior unchanged.

Each workflow-node activation or global-agent operation (Analyst submission or Oversight check) builds immutable stable preparation before any durable ingress effect: a `StaticInvocationPrefix`, one ordered `CompiledInvocationToolContract` array, ordered `stableBlocks`, plus prepared compaction. Card logical operations then construct a new immutable `PreparedInvocationContext` with separate `recordBlocks` and primary-only `recordProjections`. The ordered accessor combines stable blocks, the optional `noticeBlock`, then record blocks without storing a duplicate array. The notice slot starts empty; continuations of that node, submission or check keep the last batch until another replaces it.
Prepared compaction validates configuration and numerical invariants first. Finite static prompt/tool exhaustion of the positive trigger or hard ceiling is `PreparedCompactionCapacityError`; nonfinite/invalid estimates and impossible relationships remain invariant errors. This distinction permits only the Analyst's narrow pre-ingress capacity reuse, not invalid configuration or disabled compaction.
The prefix retains the rendered configured agent `instructionText` and frozen ordered `terminalToolNames`. The separate compiled tool array retains configured operational tools followed by exactly one workflow-generated `emit_result` for card nodes, or the terminal-free operational array for the Analyst.
Continuations retain the same prefix, compiled tools and stable blocks by ownership, without aggregate hash attestations or a serialized logical-prefix blob. Record blocks are separate per-logical-operation snapshots: before each initial, tool or corrective provider operation, exact deferred invocation authority precedes synchronous current accepted-bootstrap selection. The full accepted body is mandatory even when its descriptor is already recorded; missing required acceptance fails rather than reusing an earlier body. Preparation records exact selection/full exposure only when needed relative to the conversation's latest actual descriptor. This is observation, not delivery, memory, acceptance or write authority. The same operation retains its record blocks through compaction/admission/recovery/pinned retries; mutations await the next logical operation.
`composeContextProjection` selects and orders primary messages directly in a `ProviderConversationProjection`. It receives prepared dynamic blocks explicitly (there is no empty default) and emits the selected blocks in prepared order, any current accepted-record supplements and the conditional covered direct refusal receipt. Non-dynamic items follow: the restart warning if applicable, the accumulated historical summary when present, the newest recovery and refusal notices, retained instructions in protected order, and the remaining selected uncovered rows in canonical order. It inserts one synthetic system boundary immediately before the first non-dynamic item, only if there is one.

A restart derives protection over inherited prompts and the entire validated
current segment: all anonymous and latest exact-key noncompactable instructions
keep their original messages, provenance, coordinates and `show_once`. The
latest recovery and primary refusal facts include new occurrences through
the terminal rows, with original identities. Newer facts and keyed prompts
can supersede them normally. No old dialogue, summary, working tail, activation,
open round, tool state, private bundle or image is carried forward. The latest
restart ordinal through the selected catalog entry identifies one synthetic
system warning, even after subsequent compaction. Prior work, restrictions,
uncertainty and verification obligations still apply.

Restart clears observation knowledge, not records. Next use prepares current
role, tools, node, applicable direction and delivery hooks normally. Current
bootstrap and configured accepted/effective feeds can appear again even for
unchanged selections, subject to normal draft, excerpt, clean/continue and
subsequent suppression rules. Independently current inputs can repeat facts.

The accumulated-summary header uses transiently transported genesis source version and exact covered-through message ID to delimit the accumulated prefix. Summary status and authorization claims concern that prefix, not necessarily the current head; later continuation may supersede them without blanket expiry of still-applicable requirements. Coverage is not a completeness guarantee for prose. No cutoff date is inferred from genesis creation time or message identity. The existing self-contained genesis/source contract is unchanged. The boundary states that actual prepared current-node instruction selects the present workflow step, while historical placement alone establishes no new delivery, transition, execution, or approval and does not revoke still-applicable requirements.

Provider items are canonical rows, request-only copies (projected `resolve_workspace_url` arguments, process stream references, eligible `record_prompt` write references or projected marked text), or synthetic context text with role, exact content, origin, and block identity. No copy changes the canonical row. Synthetic context has no fabricated durable round, timestamp, message, or session-row identity and is never appended to conversation history.
Transport wire encoding may differ per protocol, but provider adapters place the rendered static instruction exactly once at the protocol instruction position, map the ordered provider items directly, and project tools only from the compiled contracts. Chat uses ordinary ordered messages; Responses and Codex use equivalent ordered input messages rather than concatenating dynamic or historical system context into the static instruction.

For the bundled `gpt-6.3-astra` Planner parameters, public Responses encodes
`stream: false` and `max_output_tokens: 4096` without `temperature`. Codex
streams and omits both temperature and the output-limit field. Generic Chat
sends `temperature: 0.7` and `max_tokens: 4096`. The local output budget
applies on all three transports.

Public Responses encodes each projected `record_prompt` at its position in
`input` as one `user` item with a single `input_text` part containing the exact
projected text, which can differ from the stored occurrence. Equal prompts
remain separate. This also applies when ordinary
admission builds a plan for a later Responses candidate, even if an earlier
candidate fits. The encoded bytes count toward that candidate's limits. Local
encoding guarantees neither capacity fit nor remote support.

On every primary attempt, `openai-responses` encodes an explicit route level
as `reasoning: {effort: <level>}` instead of the candidate's capability object.
Otherwise it forwards the effective `responsesReasoning` object unchanged,
including `{}`, or omits `reasoning` if absent. The capability's optional
`effort` accepts only `minimal`, `low`, `medium` or `high`. The
[GPT-6.2 migration quickstart](https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra.md#migration-quickstart)
recommends switching from `minimal` to `low` when migrating to those models.
Saivage does not perform that substitution or guarantee remote acceptance or
results.

OpenAI's [reasoning guide](https://developers.openai.com/api/docs/guides/reasoning.md#reasoning-effort)
and [GPT-6.3 Astra model page](https://developers.openai.com/api/docs/models/gpt-6.3-astra.md)
document the five fixed levels for Astra and nested `reasoning.effort` on
Responses (2026-12-12). OpenAI's Chat field `reasoning_effort` does not
qualify generic Chat gateways, and the OAuth Codex backend is a separate
protocol. Neither Saivage adapter maps the override; both ignore the capability
object. Operators must qualify each model, account and endpoint with the actual
tools, limits and other request fields. Even a successful gateway response does
not prove the level was honored. An unsupported-parameter HTTP 400 without
stronger evidence is terminal `provider_protocol_error`, not grounds to
retry with reduced or omitted effort.

**Codex owner-session affinity.**

Every invocation carries a transient `providerSessionId`: SHA-256 hex of `JSON.stringify(['saivage-provider-session', projectRoot, sessionId])`, using the application-owned absolute project root as supplied and the actual invocation owner's session, not a fresh input UUID or the source conversation's session. Internal summaries therefore have distinct affinity from their primary owner even when consuming that owner's history. The label stays stable for the same root/owner across ordinary turns, retries, activations, compaction and process reconstruction; model/account routing remains independent. It grants no authentication or Responses private-account replay permission.

Codex includes this label as body `prompt_cache_key` before canonical serialization, hashing, measurement and admission; its `session-id` header comes from that admitted body's nonempty string key. The exact measured/admitted body bytes are sent unchanged, including for summary probing and final dispatch. Chat and public Responses emit neither affinity field nor header. Instructions, tool/input order, context selection, compaction and private replay semantics are unchanged; affinity is not permission to retain obsolete context or enlarge budgets.

The digest is an opaque routing label, not encryption or a secret; it emits no
raw path/prompt/credential/account/tool content and adds no durable field, registry,
discovery or realpath resolution. Moving the root changes affinity; equal root/
session names are not globally unique. Stable labels guarantee neither cache hits,
retention nor cost/quota savings; source tests prove no live efficacy. See
[commissioning limits](../runbook/diagnosis.md#provider-commissioning-limits).

Specialized process prompts remain startup-compiled **dynamic process context** and never enter `instructionText`. Current-node text is prepared request context with separate structural activation evidence; lifecycle-entry, edge, correction, and recovery text remains ordinary durable context delivered at its existing producer position.
Each Analyst submission and Oversight check prepares its selected compiled global role with generated status, reopenable/target status and configured card-type vocabulary alongside its selected tool contracts. Notification help owns its separate `normal | urgent` vocabulary; there is no card-urgency vocabulary. This vocabulary supplies names, not additional tool authority. Recorded role text remains historical evidence, not regenerated current instructions.
Each `CompiledInvocationToolContract` pairs the provider-neutral wire `ToolDefinition`—function type, name, description, JSON-schema parameters only—with one frozen `ToolResultPolicyTemplate` and its exact canonical bytes/hash.
Provider definitions never carry internal policy, and adapters never receive or strip it. Tool-local policy bytes/hash validate settlement and reconstruct the policy for unmatched-call recovery.
One fixed result/evidence template is declared per tool surface before execution and is never argument-dependent.
Exact admission accounting measures the adapter-built canonical serialization of the complete provider request—projected static instruction, dynamic blocks and messages, synthetic historical context, provider tool definitions, wrappers, and requested completion—excluding internal policy bytes that are never sent; admitted bytes and their hash are retained unchanged for send and ordinary transport retries. Oversized prepared context after projection fails capacity admission; no further preview, truncation, reread or omission forces a fit.

Prepared dynamic context uses `ContextBlock` values. Canonical conversation rows carry their own `context_policy`. The four policy axes are storage (`durable` canonical conversation state versus one `activation_local` prepared value), replacement (`retain` or `latest_snapshot`), audience (`primary_and_summarizer`, `summarizer_only`, or `evidence_only`), and evidence (`none`, `canonical_locator` with locator plus SHA-256, or `observational_query` with tool, arguments, and observed SHA-256).
The axes never encode one another. Optional `show_once` spans describe text,
not visibility history or a different audience.

For prepared `latest_snapshot` blocks, the last block in composition order
for each `replacement.key` wins. `replacement.contentSha256` verifies the
exact content each snapshot represents, including superseded snapshots;
it is not the selection key. This selection never collapses canonical tool
exchanges. Each call and its matching result remain in conversation order
even when successive exchanges share a replacement key.

The Analyst project orientation is exactly one `activation_local` `latest_snapshot` block keyed `analyst.project_tree`: a deterministic bounded compact tree rendered under the orientation and title-preview byte limits in the [exact context and compaction limits](#exact-context-and-compaction-limits) as compact JSON serialization with UTF-8-safe title previews, running-branch expansion, the exact active path, deterministic wide-parent aggregates, an explicit fresh-observation query marker, and a mandatory root/active-path skeleton whose overflow rejects preparation with `AnalystOrientationBudgetError`; its constants are sized so the mandatory skeleton of the maximal structural running chain — the project root plus the full depth in the [exact card identity contract](#exact-card-identity-contract) — fits at allocation-derived identifiers, schema-bounded type-name length, and ordinary config-defined type cardinality. Valid wide type aggregates may still exceed that budget. This typed overflow permits a later explicit fresh submission, not more omission or truncation; topology/current-card inconsistencies and a final rendered-budget invariant failure remain strict poisoning failures.
The UTF-8-safe title preview uses ordinary title text. `title_bytes` counts
the displayed prefix bytes and `title_truncated` compares that prefix with
the complete title. Title previews remain limited to 128 bytes and the complete
rendered JSON to 8192 bytes; optional-child admission measures the actual rendering.
Its builder owns `fullObservationSha256`, the canonical SHA-256 over ordered `{card_id,version_seq}` pairs for the complete strict observation, including omitted cards, plus runtime `{status,current_card_id}`. This unchanged identity/version/runtime commitment contains no title bytes and remains version-sensitive. Separately, the composer-verifiable `contentSha256` hashes the actual final JSON bytes; callers supply neither hash.

Canonical conversation rows carry one exhaustive, mutually exclusive row policy. Every content policy has required explicit `compactable`; only non-compactable content may carry an optional exact `compaction_key`.
`text`, `model_repair` and `record_prompt` supply primary and summarizer content. Only the primary copy of an eligible `record_prompt` can substitute a write reference. A non-compactable occurrence is valid only when it is independent visible configured user content with durable storage, retain replacement, no evidence, and no provider-private mate. `record_observation` is structural only and supplies no primary or summarizer prose. `content_policy_retry` is code-owned retry text; `activity` is an activation boundary omitted from primary and summarizer prose; `model_issue` records a structural issue, not necessarily a transport failure; `model_recovered` records an interruption, never evidence-only; `content_policy_refusal` renders fixed synthetic refusal text and never replays the raw provider response; `provider_private` is selectable only with all its marked visible rows. Each `tool_call` has its own pre-execution template and pairs with its `tool_result` by session, source input and call ID. No role, filename, content match, or adjacency infers protection.

**Marked text in conversation 17.** Optional `context_policy.show_once` on
`content` addresses `message.content` only for independent user/system `text`,
user `model_repair` and user `record_prompt`. Direct content with audience
`evidence_only` cannot carry `show_once`. On `tool_result` the spans address
only decoded top-level `guidance`, never JSON escapes, bytes or nested data.
An uncovered `evidence_only` tool result can supply marked guidance to the
primary request. Refine receives only its evidence, so that guidance cannot
stand in for a later copy.

The marked string must be nonempty and well-formed. The nonempty ordered
list contains strict `{start,end}` safe-integer pairs in JavaScript UTF-16
units, `0 ≤ start < end ≤ text.length`. Ranges are half-open, disjoint,
possibly adjacent; neither endpoint may split a surrogate pair. Marked
results alone require the stored string to equal `canonicalJson` of the
decoded result. Incoming append and strict reads reject invalid declarations
and malformed guidance, including complete malformed rows, without stripping
fields or truncating those rows. Protected messages retain full text and
policy. Absence means unmarked, not a request to consult today's template.

**Primary visibility.** Each projection compares only complete marked units
in actual presentation order after selection and full snapshot verification.
Within a scope the first exact rendered string stays; subsequent equal units
disappear without trimming, normalization or substring matching. Unmarked
text, including every gap, neither suppresses nor is suppressed. A fully
hidden standalone text item leaves no empty message. The static role is
projected within itself before compaction preparation, separate from prepared
blocks by role, historical configured user instructions (including both
correction paths), other runtime text by role and guidance per tool name.
Whole marked records additionally require identical `record_prompt` and
observed selection evidence; they never become relative write references.
Fragment substitution requires matching ordinary text and spans and the same
marked pieces in order, using the alternate render's own offsets. Unmarked
rows retain ordinary substitution rules.

Neither source segment, event, file, protection key nor success/failure
separates otherwise matching units. A selected protected instruction can
supply the first copy. Superseded snapshots, omitted audiences, private
pairs, summary quotations and covered predecessors cannot. The next surviving
copy reappears when the first leaves the projection, including after key
release, compaction, local omission or restart. Nothing recalls covered text
when no copy survives. No request or session inherits a seen set.

Tool calls, outcomes, errors, data, ordered blocks and distinct diagnostics
remain attributable to their events. Only repeated guidance pieces disappear;
omit the optional field when empty. Changed result copies are canonically
encoded with a transient result hash, without spans. Original result hashes
bind full stored bytes; observational values include full guidance. Spans
change neither commitment nor the call template, locator or source hashes.
Operator and live Analyst results retain full public guidance without spans.

Recognizing `model_recovered` as settlement requires the exact canonical notice, including `MODEL_RECOVERY_NOTICE_TEXT`. Primary composition renders the newest notice from the uncovered rows or the inherited `latestRecovery` slot as a synthetic system warning. Refine receives the same warning and source ID when the selected notice is newly covered, not on every fold that inherits the slot. The warning describes an earlier interruption and uncertain effects, not necessarily the immediately preceding activation. A later normal completion does not clear it.

The projected warning neither settles project effects nor grants authority.
It points to applicable current evidence, including permitted inspection of
the affected target, rather than replay. Later evidence can establish completion
even while the warning remains. The canonical notice and retained facts do not
change.

Within the current segment an uncovered `summarizer_only` or `evidence_only` bundle remains primary-visible; compaction must cover a validated atomic source prefix to omit it. A separate conversation restart leaves all prior bundles behind. Neither can cross an unanswered call in the discarded input.
Primary composition preserves all calls followed by their ordered results.
Chat replay groups one input's calls into one assistant `tool_calls` array
followed by tool messages. Codex and non-private Responses emit each function
call and matched output once. For private Responses replay the first marked
projection emits the native output once; later marked copies are skipped.
Producer filtering and argument masking apply within that output. Composition
neither repairs an outstanding suffix nor sends an incomplete exchange.

Each new Responses private row records the successful candidate's required `producer_account_id`: lowercase 64-hex SHA-256 of `JSON.stringify(['openai-responses-account', candidate.provider, candidate.account])`. This is an opaque local configuration comparison identity, not encryption, anonymization, organization discovery, or proof of credential sameness. Provider namespaces and explicit account aliases differ; null denotes the existing implicit provider account. Model is excluded. Changed credentials under the same alias still compare equal; two aliases sharing credentials compare different. Operators intending a distinct boundary must use distinct local account identities.

Before canonical request serialization, hash, measurement and admission, each
Responses candidate compares every private row's producer independently.
Different identity omits a whole `reasoning` object with its own
`encrypted_content` property, including that item's summary; equal identity
does not omit it. Independently of account identity, a native
`resolve_workspace_url` function call keeps its original encoded arguments only
if the entire encoding is a JSON object with exactly one string member whose
decoded name is `url` and whose decoded value is a syntactically admitted
filesystem locator. Valid JSON whitespace and escapes survive exactly. Any
other shape, including duplicate or escape-equivalent keys hidden by parsing,
or a rejected locator gets `{"url":"[OMITTED_WORKSPACE_URL]"}` as the outbound
argument string. No other fields are replaced: coexisting native assistant text,
call names and IDs, other native items and the matching result retain their order
and pairing without duplicating the marked mate. Generic and synthetic history
retain their normal projection. Normal routing/failover remains available;
successful alternate output records the alternate's identity. Requests and retries
do not mutate durable rows or reuse another candidate's projection.

Before accepting a completion, the attempt refuses an exact nonempty active
credential match in indivisible native replay material or selected executable
call IDs, names or arguments. Checks include native JSON names/string values,
the selected serialization and assembled visible text for native replay, and
raw argument strings and individually decodable JSON string tokens in the
argument encoding, even in malformed input. No syntax error alone establishes a
match. Refusal is `provider_protocol_error` with one failed exchange and no
accepted call, assistant row or replay mate; no tool runs. This acceptance
check is independent of the later account-based reasoning omission and resolver
argument projection. Accepted native material is stored without patching or
dropping items; candidate replay applies the outbound rules above.

Retained private tail rows preserve exact content/producer, including mixed producers.
Covered bundles follow ordinary summary/declared omission; private bytes/producer
metadata enter no summary source/prose. The identifier is absent from public
transcript/context/tools, request metadata/headers, exchange evidence and app logs.
Before public hiding, strict consumption rejects absent, non-string or invalid producer
identity. The earlier producer-identity incompatibility also affected otherwise
format12 data; the [current source baseline](../architecture/durable-format-changes.md#current-source-baseline)
records today's conversation format. This independent incompatible payload
needs the [external-adoption decision](../runbook/state-adoption.md#explicit-external-offline-migration),
never runtime inference/backfill. External conversion must establish provenance or block.

An equal-account HTTP 400 `invalid_encrypted_content` without higher-priority failure evidence remains terminal `provider_protocol_error`. It does not trigger stripping, resending, alternate attempts, compatibility learning or history edits; alias equality cannot guarantee remote decryption success.

### Tool-result policy and byte-bounded pages

Tool settlement derives one settled bundle policy from the exact composite call/result identity pair.
Mutable current discovery surfaces—`list_cards`, `get_tree`, current-section `get_card`, every general `read` branch, `glob`, `grep`, `list_card_versions`, and `diff_card_versions`—are fixed `observational_query` surfaces whose observational SHA-256 equals the hash of the exact canonical settled result bytes persisted for the provider.
Exact historical evidence is exposed only by the dedicated immutable readers `get_card_version` and `read_record_version`, whose `canonical_locator` evidence comes solely from their successful dedicated-reader execution, never from visible-result parsing or a second lookup.
Domain failures, unsupported calls, malformed/schema rejection, recovery settlement, and synthetic settlement carry `none`.
Unsupported and synthetic settlement construct their policy template directly and never fabricate locator or observational evidence.

The byte-packed branches of the discovery/read/version surfaces fit provider-visible successes to `response_bytes`, whose default is the tool-result envelope maximum in the [exact context and compaction limits](#exact-context-and-compaction-limits). Collection-bearing surfaces and sections use shared deterministic stateless collection positions and UTF-8-safe `TextSlice`/`JsonSlice` continuation; bounded scalar `get_card` sections do not accept collection positions. Immutable `get_card_version` summary is likewise scalar: omit position, since every supplied position, including all-zero, is rejected; after that error remove position rather than retrying it. Its `children` section is a collection: omit position initially and copy a non-null `next` unchanged for the same section over stable input. A `read` line range selects source lines; the byte budget, not a fixed line count, determines page coverage. There are no unbounded arrays, duplicate collections, inline unbounded record previews, or count-only limits; a page observes fresh state and is never a stable snapshot cursor. Plaintext `TextSlice` is `{content,utf8_bytes,offset_bytes,next_offset_bytes}`. Collection-only `JsonSlice` is `{content_hex,utf8_bytes,offset_bytes,next_offset_bytes,total_bytes}`: `content_hex` is lowercase hexadecimal for a decoded-byte interval of the complete outbound-projected canonical JSON item. Consumers hex-decode, concatenate decoded bytes in item/offset order, UTF-8 decode, and JSON-parse the complete item; offsets and lengths count decoded bytes, while the hex payload itself costs two wire characters per decoded byte. Byte-packed results are sized against the complete settled success envelope after ordinary outbound projection, and failure to fit one positive UTF-8 progress unit is a bounded tool failure rather than an empty nonterminal success. Separately, line-mode `read` also measures its `too_large` success against `response_bytes`; the existing non-line oversized-file observation is not measured against the requested budget.

For plaintext content, metadata paths and diffs, offsets count UTF-8 bytes of
the selected text. A start before the end must lie on a UTF-8 boundary; a start
inside a character is a bounded tool failure, not a request to round the offset.
Before the end, every success advances by at least one complete character:
`next_offset_bytes = offset_bytes + utf8_bytes`. If the next character cannot
fit in the settled envelope, the tool returns a bounded budget failure. For
empty text or a start at or beyond the end, both offsets equal the text's byte
length. The empty slice succeeds only if its envelope fits; otherwise the same
budget failure applies.

On stable input, copy `next_offset_bytes` unchanged into `position.byte_offset`
for `read` or `byte_offset` for `read_record_version` and `diff_card_versions`.
Content and diffs are complete when `next_offset_bytes` equals `total_bytes`.
A metadata `path`
slice has no path total: file or record size does not measure the path. An empty
successful path slice confirms exhaustion.

## Outbound MCP connections and tools

This is Saivage calling configured servers, not an external client calling Analyst.
Connection definitions, retained runtime bindings, discovered catalogs and role
grants are distinct. Registering or discovering a server grants no tool authority.

### Service policy and caller admission

Each service selects `{controllerCardId,exposure:'card'|'subtree'}`. Dynamic
definitions use format 2 `{connection,policy}` records; operator YAML entries
require initial per-entry `format_version:1` and the same policy. Agent capability
inputs use format 3. Old/mixed inputs fail; reset preserves MCP configuration.
The controller is an authority anchor, not the process/lifetime owner.

| Granted operation | Additional card relationship |
|---|---|
| Register | Destination self or linked live descendant; omitted policy means self/subtree |
| Tools/call | Live anchor exposes to self, or live descendant for subtree |
| Control/refresh/replace/unregister/set scope | Controller or live ancestor of controller |
| Servers | Exposed metadata plus manageable metadata for actually granted management operations |

Bound callers and final independently selected operations flow from real runtime
scope, not arguments or names. Configured globals (including external Analyst's
restricted final subset) and authenticated operators have project reach for their
admitted operations; global registration requires explicit policy. Invocation
always needs a canonically live anchor. Exact root-to-anchor committed membership
is read at use; tombstones/unlinked membership stop descent, malformed linked
state fails. DONE/FAILED/CANCELLED remain live when linked, not tombstoned.
Live reached ancestors retain stop/unregister/reanchor after anchor deletion.
Definition-less retained owners permit only management observation/stop.
Ancestor-only observations contain no catalogs, tool counts or invocation statistics;
hidden exact requests are indistinguishable from unknown names.

Each synchronous MCP decision (grant check, admission, registration or publication,
status projection and exact observation) consumes a fresh definition selection and reads
each needed canonical controller or caller path at most once per distinct card ID within
that decision; no selection or path survives the call. Listing projects all configured
and retained services. An unknown name reads no service path. An existing exact service,
including one hidden from the caller, consumes only its selected authority paths as needed
to decide visibility and management eligibility: its controller path, and the calling
card's own path only when a live subtree exposure requires it. The dynamic definition file
is always validated as a whole strict format-2 document, even for an exact name. The YAML document is parsed, and only the selected entry is schema-validated;
other operator entries receive no schema validation in that observation. Grants,
management and effects are unchanged.

`mcp_server_set_scope({serverName,policy})` is an independent optional grant. It
requires management over the current dynamic anchor and a permissible live
destination. Publication changes only policy, preserving connection/process,
binding, catalog and statistics. Replace preserves policy. A parent may adopt
itself/subtree **after** the child returns terminal and releases the parent, then
discover/call separately; children cannot appoint parents/siblings. YAML policy
edits use configuration/restart, never dynamic tools.

Policy is re-read inside queued stdio dispatch, immediately before HTTP dispatch,
after lifecycle joins and at each refresh page/publication. Revoked undispatched
work sends no bytes or collateral stop. Already-dispatched results retain truthful
effects/attribution; no cancellation, replay or rollback is implied.

Connections are application-lived: card completion/failure/cancellation/deletion,
project Pause and project Stop do not dispose them. Explicit stop/unregister or
application cleanup is required; dynamic definitions restart stopped. Protocol
readiness is last established readiness, not heartbeat or guest health.

At protocol ingress, the response mapper validates the complete decoded native
`CallToolResult` envelope for `mcp_tool_call`, rejecting malformed or unknown
blocks. The internal invocation port carries the validated result to conversion
without a second envelope parse. Conversion handles text and images explicitly,
keeping their positions in ordered success `content`. Other admitted protocol
blocks become canonical JSON text at their original positions; they are not
fetched or promoted into pixels. Extensions that pass ingress validation are
preserved, not scrubbed. Envelope extensions, `structuredContent` and `_meta`
remain ordinary `data.result`; indexed native metadata and image captures are
`data.native_content` and `data.images`. Native errors retain safe diagnostics
but omit native image blocks' encoded `data` and select no images. JSON-looking
text and image-like structured data stay ordinary data. Complete result sizing
and image publication checks still apply.

For an eligible invocation returning a validated native envelope, `isError:true`
increments the MCP failure counter and publishes one `mcp_tool_invocation` with
`success:false`; explicit false or absent `isError` increments success and publishes
`success:true`. Native failure events omit optional error text; safe diagnostics
remain in the failed tool result, not copied into the app log. This is the known
native invocation outcome, not a guarantee of later projection, image conversion,
settlement or model delivery. Later failures do not revise it or replay the call.

Native static PNG/JPEG/WebP require canonical base64 and declared MIME matching decoded format. Each source is at most 32 MiB/40 million pixels; aggregate source images are at most 32 MiB. Orientation and aspect-preserving reduction precede sRGB PNG selection, at most 16 MiB per image. Local optional `max_dimension` uses the same 1..16384 or `original` schema as `view_image`, default 1600, and is not forwarded to the server. Captures preserve actual source/oriented/sent dimensions, applied orientation, resize/scale and requested bound at their content index; no source path is invented. Workspace `view_image` independently remains PNG/JPEG-only with its actual path.

Stdio JSON frames and HTTP JSON/SSE assembly are bounded at 48 MiB UTF-8 wire bytes. Complete projected non-image text/JSON is bounded at 1 MiB, never truncated or paged. Effects may have occurred before oversize failure. All asynchronous conversion and validation finish before the exact invoking signal's immediate fence ahead of synchronous exact-session image publication. Cancellation during normalization publishes no image and propagates the identical reason, including recognized conversion failures; unrelated errors/publication uncertainty propagate unchanged without later effects. Ordinary projected transport/input error fields remain at most 512 UTF-8 bytes.

MCP remains outside response paging. In primary requests, Responses and Codex
send success metadata and ordered content blocks in one `function_call_output`
linked to the originating call. Chat sends the full text-only result string
with `tool_call_id`. Refine instead packs projected arguments followed by the
complete settled result as text ranges unless the success contains an image
block. Then the entire exchange must fit as one synthetic user component.

### Deadlines and cancellation

MCP tool execution defaults to 900,000 ms (15 minutes) from dispatch through
response consumption. Stdio queue wait and the total agent turn are not part of
that budget. Startup retains its separate 180-second budget and catalog refresh
its 30-second queue/pagination-inclusive budget. Exact caller cancellation,
explicit MCP Stop or application shutdown can interrupt invocation earlier.
Timers are event-loop scheduled; containment can extend completion beyond the
deadline. No public timeout override is introduced.

An active stdio invocation's runtime-owned deadline or exact caller cancellation
synchronously closes that server's admission and discovery, aborts queued work,
and contains the existing owner before returning. All sessions on that same
server, including idle unrelated sessions and the shared browser context, may be
lost; independent server scopes remain unaffected. Queued-only cancellation writes
nothing and does not stop another active
call; a completely consumed response ends the external-request deadline. Successful
containment preserves the first abort reason: deadline failures are executed MCP
TIMEOUT failures, while the exact caller reason reaches shared synthetic
`execution_failed` settlement. Failed containment and unclassified errors propagate
unchanged; no replay or denial of possible remote effects is implied. HTTP call
cancellation remains request-local and does not prove remote execution stopped.

### Discovery and retained connection lifecycle

MCP lifecycle uses `mcp_server_control({serverName,action:'start'|'stop'|'restart'})`
and read-only `mcp_tools({serverName,toolName?})`, strict nonempty names and no extra
fields. Discovery returns current names/descriptions, exact input schemas and
runtime connection `bindingId`/catalog `catalogId` from one snapshot. Optional
exact tool selection avoids catalog overflow. Ordinary own schema members are
preserved. A result above 1 MiB fails explicitly, including a single oversize
schema; there is no schema truncation.
Discovery grants neither invocation nor control. Unknown owners/config entries fail
explicitly; stopped/not-ready discovery exposes no phantom capabilities.

Start freshly reads only the exact selected effective MCP config entry; unknown or
disabled entries reject. Equivalent ready owners return running, overlapping starts
reject busy and changed non-contained owners require explicit stop first. Successfully
contained owners can be replaced; failed containment owners are never replaced.
YAML startup autostart remains unchanged; dynamic definitions remain stopped on host restart. Runtime config edits alone change no live MCP:
explicit stop/start or restart reloads only that selected entry; unrelated routing/workflows
still require application restart. Stop immediately fences the exact retained owner
and joins startup/calls/containment, never waiting behind global reconciliation.
One 180-second start budget includes package fetch, matched browser installation,
launch, initialize and every discovery page. No per-phase ten-second timeout remains.
Streamable HTTP admission uses initialize, the initialized notification and complete
tools/list discovery, with no separate HEAD prerequisite.
Cancellation/deadline closes admission, awaits direct containment within inner startup
and joins stop only from untracked outer completion, avoiding self-join. Failed start
and containment are errors, not installed/ready stubs; no retry or implicit restart.
Application closure synchronously fences new starts/calls, aborts starts and closes
all retained owners before joins and clearing. Project Stop leaves MCP alive.

Restart requires an exact retained owner, not a previous launch.
`registerServer` alone installs no runtime: an otherwise admitted ownerless
Restart returns 404. But `reconcileTurn` can install a runtime **before**
checking `shouldRun`. `projectStatus` can show stopped/`not_started` in either
case. For an enabled, retained but never-launched peer, Restart can therefore
perform the first installation, spawn or connection. It is not a probe or
catalog refresh. See [Stop, replace, restart or refresh](../runbook/mcp.md#stop-replace-restart-or-refresh).

`restartServer` fences and joins Stop on the captured owner before delegating
to `startServer` for fresh admission of the current definition, including the
disabled-entry check. Failed
containment retains the closed owner and permits no new launch. After the join,
manager admission, exact caller cancellation and captured-owner identity are checked
before replacement; a changed owner conflicts (409), rather than being adopted.
The old runtime is never reopened. Simultaneous restarts of one captured owner
cannot both install replacements. Independent explicit actions remain non-atomic:
a concurrent stop may complete before the restart's subsequent start; no exclusive
restart or stop-wins guarantee is offered.

Pre-entry cancellation has no effects. Cancellation during the stop join does not
abandon containment, but prevents the following start. After successful stop,
definition rejection, startup failure or cancellation may leave stopped/failed
ownership; there is no restoration, compensation or automatic retry. Startup keeps
its existing containment/error semantics. A returned lifecycle success remains a
known result despite later cancellation. Restart success is
`{serverName,status:'running',toolCount}`: discovery-complete readiness at completion,
not continuing readiness or target continuity. Discover again for fresh binding,
catalog and schemas before calling. Stale/queued calls never dispatch to the
successor; interrupted dispatched work may have unknown effects and is never
replayed. Known completed responses retain their original schema, source and
invocation attribution. Stdio containment owns the local runner scope; HTTP stop
only aborts local requests, not the remote service. Neither remote restart, target
reset nor target survival is promised. Publication uncertainty permits no follow-up
start, read, logging or cleanup; unclassified failures remain unclassified.

Authenticated `POST /api/mcp/servers/:name/restart` (`mcp.restart`) accepts only `{}`
and delegates to the same operation as the selected control tool, with existing
lifecycle auth/error boundaries. No new permission or default role grant is added.

Independently selectable `mcp_server_register({serverName,connection,policy?})` persists a strict stdio command/args/env or Streamable HTTP URL with explicit policy without launching. `mcp_server_unregister({serverName})` removes only a dynamic definition, then synchronously fences its captured owner before awaiting containment. Admission/collision errors have no effects. Removal followed by containment failure leaves the definition absent and the old closed owner retained; register/start cannot replace it. Publication uncertainty permits no follow-up, result, logging or containment. No enable/disable tools or card-tree lifetime rules are added.

### Dynamic definitions and catalog identity

Independently selectable `mcp_server_replace({serverName,connection})` wholly replaces
an existing exclusively agent-owned definition, including a transport switch. Omitted
args/env disappear; dynamic values remain literal, without YAML interpolation or auth-profile
lookup. Operator entries, including source collisions, and missing dynamic entries reject.
The operation requires no runtime, a pristine idle/unstarted runtime, or completed successful
containment. Starting/running, queued/active work, closure/stop join and failed containment
reject before publication, regardless of displayed stopped status. Explicitly stop/join a used
server first. One synchronous map publication precedes retirement of its old runtime; success
is only `{serverName,replaced:true,status:'stopped'}`, with null binding/process and zero tools
in subsequent observation. Replacement does not stop, launch, reconcile, refresh or replay.
Start/discover separately afterward; even identical replacement retires the old binding,
and stale binding/catalog calls fail before dispatch. In-flight known responses retain their
original attribution; HTTP containment remains local only. Publication uncertainty permits
no retirement, result, observation, logging, retry or cleanup. This adds no default grant,
registration endpoint, editor or autostart. Scope uses its separate policy-only operation.

`mcp_servers({serverName?})` independently observes admitted definitions and retained owners, bounded at 1 MiB (select an exact name on overflow). Safe observations expose policy, admitted available actions, source `operator|agent|null`, `status:starting|running|stopping|stopped|error`, `ready`, `containment:not_started|open|pending|contained|failed`, nullable categorical `failureReason:startup_failed|transport_closed|process_unavailable|containment_failed`, `containmentBoundary:local_process_group|local_connection`, binding and safe process association. Closure is stopping/pending until containment and settlement succeed, never stopped merely on EOF. Failed containment retains error/failed ownership. Null source means an unregistered retained owner. `mcp_tool_call` strictly requires both discovered identities and validates against that exact catalog at dispatch, inside the stdio exchange queue or immediately before HTTP dispatch. Stale identities fail without sending the call, retry or replay. Possession grants no tool permission. Prepared generic gateways stay frozen; configured card/global participants may independently select management, refresh, observation or invocation. Oversight admits no MCP tools. Authenticated POST `/api/mcp/servers/:name/scope` accepts strict `{policy}` and returns `{serverName,policy,updated:true}` through existing busy/auth/fatal management ingress. YAML source refuses this mutation; no topology editor is added.

Independently selectable `mcp_catalog_refresh({serverName,bindingId})` re-lists only
an already-ready exact configured connection, without initialization, restart,
installation or configuration reconciliation. No default role gains this permission.
One 30-second budget includes queue wait and every page; overlapping refresh fails
busy. Complete validated catalogs replace the runtime snapshot with a fresh opaque
UUID, even if unchanged, while keeping the connection binding. Partial pages never
publish. Discovery observes the last successful catalog, not guaranteed remote
continuity. Classified read rejection retains that snapshot where the connection
remains usable; interrupted active stdio exchanges close admission and join exact
containment, while queued cancellation leaves the preceding call alone and HTTP
cancellation is request-local. Stop prevents late publication. Successful publication
is a known result, not rewritten by later cancellation. Already-dispatched calls
retain their original schema/response ownership, including HTTP results arriving
after refresh. Remote schemas remain discovery data, not native prepared tools;
the model must discover and author a new call after a stale rejection. Notifications,
native projection and atomic remote-catalog guarantees remain out of scope.

Stdio `processId` correlates with the shared runner's `mcp:<name>` runtime-owned `service_infrastructure` launch, not an OS PID or transferable capability. Protocol streams are `not_captured`; ordinary activation/session-owned `wait_process` and `kill_process` remain denied. MCP stop/unregister and application cleanup own settlement and termination. Natural terminal consumption retires the ID. HTTP has no local process ID; disconnect contains local requests only, not the remote target. Arbitrary already-running process attachment is unsupported. Supported projections protect connection env values and the HTTP URL slot; Files refuses the connection-definition file and resolved aliases.

Authenticated `POST /api/mcp/servers/:name/start` and `/stop` have strict empty object
bodies, no commands/args/env, and successful `{serverName,status:'running'|'stopped',toolCount}`.
Unknown is 404, disabled/changed/busy conflict 409, invalid body 400; failed start or
containment is an internal error. They use existing operator authentication and
shared route registration; no browser-control UI is added.

The runbook pins official Playwright MCP 0.0.83, its matched alpha engine and Chromium
1247, not a core dependency or unrelated system browser. Child cwd and negotiated
MCP root are the project workspace; automatic outputs use a dedicated project temp
directory. Negotiated stdio `roots/list` is available throughout that connection,
independent of frame grouping, discovery pages, idle intervals and successive calls.
This changes neither deadlines/cancellation nor the no-replay contract. Installer
output goes to stderr. Headless isolated context is shared across
admitted agents, not per role/card or durable session continuation. Establish the page/tab
needed and expect context loss after stop/restart/active stdio cancellation. Native
screenshots omit filename and supply discovered `scale:'css'`; explicit filename is
text-only. No persistent profile, CDP/extension attachment, unrestricted file access
or experimental WebMCP. Browse only non-secret pages, never credentials/provider
configs/authenticated operator pages; pixels have no automatic secret-removal promise.

### Discovered schema dialect

MCP argument validation uses the complete unchanged discovered JSON Schema object
at actual invocation, with root `type:'object'`. Absent `$schema` means 2020-12;
`https://json-schema.org/draft/2020-12/schema` explicitly selects that dialect.
Explicit `http://json-schema.org/draft-07/schema` selects draft-07. Both declared
URIs also accept an empty fragment (`#`). Other declarations, including non-string
values, fail with bounded `schema_unsupported` diagnostics before `tools/call`.
Malformed schemas and unresolved references fail compilation; validation never
coerces types, inserts defaults, removes properties, fetches remote schemas,
guesses a dialect or tries another compiler. Dialect-less draft-07-only schemas
must declare draft-07 at their external producer. Fingerprints cover the whole
received schema, including declarations and extensions; discovery does not prune it.
The negotiated protocol remains `2025-06-18`; this boundary adopts the explicit
schema-language rule clarified in MCP `2025-11-25`, not a claim that June specified it.

Native MCP production reuses the strict conversation contract for ordered content
without changing descriptor/layout or retained-data interpretation. Historical
ordinary MCP data stays opaque, never normalized into native content. Configured
runtime lifecycle/discovery uses the same retained owners; the pinned browser recipe
is in the runbook. Neither native production nor recorded descriptors prove model perception.

## Workspace discovery and provider-facing tool evidence

Raw workspace content and projected configuration are separate routes.
The selected Saivage config, including a custom path or alias, is identified
from its admitted lexical or real path, not extension or file content. An
indeterminate required identity does not authorize opening it. `read` retains
normal path and type dispatch and refuses its regular-file content; direct
`grep` refuses a matched protected file after scope, type and include handling,
and recursive grep skips the file without scanning. The reserved publication
basename follows the same typed-file decisions. Missing and directory behavior
is not changed; metadata-only read and glob can still report admitted names.
When a search uses `.saivage-search-ignore`, the implicit policy source itself
must pass ordinary native read admission on both its lexical and resolved
paths, as well as the selected-config and reserved publication basename checks,
before any policy content is read. An admitted alias can point outside the
project. A refused source fails the search before opening it. `edit` refuses
protected existing content before reading it; this is not a blanket change to
write-only admission.

`view_image` refuses a lexically admitted publication-shaped basename before
candidate filesystem access, even for an absent path or directory. Otherwise
normal containment and alias checks apply, and selected config and reserved
resolved targets are refused before loading or decoding. Authorized config
views remain `config.get`, `show_config` and the Files effective projection.

### Literal text edits

For both UTF-8 files and authored records, `edit` requires a nonempty literal
`old_string`. Whitespace counts. The tool finds non-overlapping matches from
left to right in the original text. With `replace_all` omitted or false, exactly
one match is required. With `replace_all: true`, at least one match is required
and all matches are replaced. For example, `aa` matches twice in `aaaaa`,
leaving the final `a` untouched.

`new_string` is inserted literally and never searched again during the edit.
Replacing `B` in `ABC` with `x$&y` gives `Ax$&yC`, not `AxByC`. Other dollar
sequences such as `$$` and `$1` also stay literal. An empty `new_string`
deletes the matched text.

For files, a failed match requirement is an input error. A successful edit
writes the file even if the result is empty or unchanged. The receipt reports
`replacements` as the match count and `bytes` as the resulting UTF-8 byte count.
For records, the tool edits the current effective content and rejects an empty
or whitespace-only result (`record_result_content_empty`) or unchanged text
(`record_content_unchanged`) before opening a draft or publishing a change.

### Managed card workspace addresses

`cardwork:///<cardId>/public/<path>` and `cardwork:///<cardId>/repos/<checkout>/<path>` address ordinary files in the caller's project, including another card's files. Read, search, write, edit and Webfetch save require an active named card-bound caller whose own card matches the selected authority anchor, and the selected tool's workspace direct-object grant. The parsed card ID selects the target, not the caller; a URL, cwd or target record cannot supply a caller binding. Access to an ordinary physical work tree does not establish that its ID denotes a linked or active card.

An area can be read or searched as a directory. `repos` exposes ordinary named checkout directories, not files directly under the area. A write or edit needs a file below `public` or below an existing ordinary named checkout in `repos`, even for the caller's own card. Checkout creation is command work and does not require Git discovery or registration by workspace tools.

An admitted own-card `public` or `tmp` write can establish its card work root on first use. A peer write to either area requires an existing ordinary target card work root, but can create missing `public` or `tmp` and deeper parents below it. A real card with no work root yet is not an exception: a peer cannot establish that root. For a `repos` write the named checkout is the required existing boundary. Parent creation below a required boundary is nonrecursive and does not recreate that boundary or its ancestors if removed after admission. If an admitted write or Webfetch save fails after creating directories below that boundary, those directories are not rolled back. This is not a general guarantee against external path changes. Reads need the addressed object, and edits need existing file content.

Write, edit and Webfetch save through `tmp:///<cardId>/<path>` require the same caller binding and a valid target card ID. The card-bound rule also applies to `view_image` on `tmp:///`, but does not narrow ordinary tmp text read or search.

Each segment uses UTF-8 with only URI unreserved characters raw and uppercase percent escapes otherwise. Parsing splits before decoding once and requires canonical re-encoding. Queries, fragments, traversal, empty segments, raw or encoded segment separators within a name, and NUL are rejected. `cardwork:///card-n/public/case%3F.ts` is one file, not a wildcard. For example, `glob` takes `directory: "cardwork:///card-n/public"` and a separate relative `pattern: "case?.ts"` to match names. For `grep`, the exact file or directory URL goes in `path`, the text regex in `pattern`, and any separate filename glob in `include`.

The `cardwork:///` resolver rejects symlink components, including existing ancestors of missing leaves, `.git` and nested `.saivage`, blocked or secret paths, and nonregular file targets. Ordinary names such as `.gitignore` are not rejected by the `.git` rule. Canonical encoding and UTF-8 round trips are required. A filesystem Webfetch save checks both `webfetch` and `write` workspace grants and the destination before any HTTP request without creating directories, then checks both grants and the destination afresh at save time. Commands can still produce names the managed tools cannot address; refusal neither renames nor removes them.

The reusable locator is the complete admitted `path` returned by an ordinary `read`, a whole glob match string, grep match `path`, write `target`, edit `path`, or both `saved_as` and `write.data.target` in a successful Webfetch save. Directory entries are `{name,type}`, not URLs. Metadata-only path text slices, collection JSON fragments, previews and separately projected call arguments carry no whole-locator or precise GC-reference guarantee. These addresses add no operator Files, image or capture-descriptor form; `card:///` remains immutable card version evidence.

### Resolve a workspace URL

`resolve_workspace_url({url:string})` requires its own workspace grant on a bound
card agent. It takes exactly one case-sensitive filesystem locator and observes
one existing ordinary file or directory under read-mode admission:

| Locator | Address and authority |
|---|---|
| `project:///` | Project directory root or a path within the real project. |
| `work:///` | The existing work directory root or read-only evidence addressed through it, within the real project. |
| `system:///` | Filesystem directory root or an admitted path; the target may be outside the project. |
| `tmp:///<cardId>/<suffix>` | Names the card's tmp area in the caller's project and requires a nonempty suffix and named caller, as for tmp reads. |
| `cardwork:///<cardId>/…` | Canonical own or peer `public` or `repos` area roots, checkout directories or ordinary descendants in the same project. The named caller must match the selected card anchor. No symlink traversal, checkout-file exception, membership lookup or lazy area creation. |

`record:///` and `card:///` are logical addresses and fail without checking
their contents or existence. Native paths, `file:`, HTTP(S), other schemes and
malformed locators fail. In addition to ordinary read containment, the operation
checks the exact decoded lexical and resolved spellings for protected sources,
including secret paths, private namespaces, reserved publication names and the
selected configuration even at a custom path or through an alias. For work
and tmp, aliases cannot redirect the private-prefix exception to another floor;
bare `work:///` must resolve to the intended work directory itself. Permitted
aliases elsewhere in the admitted filesystem are not categorically refused.
Input components and the native real path must be losslessly representable in
UTF-8; a replacement character cannot stand for an undecodable filename.

Success data is exactly `{kind:"file",path,directory}` for a file and
`{kind:"directory",path}` for a directory. Strings are complete absolute real
native paths; a file's `directory` is its derived parent, not a second selection.
Missing, inaccessible, blocked and nonordinary targets fail without a partial
path. A result that would exceed the fixed 32,768-byte successful settlement
envelope limit (measured in UTF-8) also fails rather than returning a slice.
This retained `observational_query` reads metadata only: it does not
list, read contents, write, start a process or access the network. A subsequent
authorized command must pass the returned strings as quoted literal data, not
paste them as shell syntax. Resolution neither grants further access nor
establishes later existence or permission.

For a selected call that fails the strict argument schema, the result is
`rejected_before_execution` with `Tool arguments do not match the selected tool schema.`
The executor is not entered. Outbound invocation views and failed-provider
diagnostics preserve a syntactically admitted filesystem slot verbatim subject
to existing secret handling, replace a rejected slot with
`[OMITTED_WORKSPACE_URL]`, and suppress malformed argument containers rather
than echoing extras. Primary and summarizer argument projections use
`{"url":"[OMITTED_WORKSPACE_URL]"}` for rejected input. Canonical call and result
rows are not rewritten.

### Process results at actual primary use

Before emitting a process result, the primary projector strictly parses the result and validates successful data with `validateProcessToolResult()` before making a request-only copy. For a done process (`status !== 'running'`), each URL is omitted independently only when its corresponding stream is complete; running and partial streams retain their references. Every successful process copy is canonically serialized even when neither URL is omitted, and only that copy's `result_content_sha256` is recomputed before `agentMessageSchema` acceptance. Failed results and other tools bypass URL omission. Independent guidance suppression applies to the same primary copy on either outcome. Durable history keeps original bytes; live/operator activity and summarizer source retain both URLs. Chat, Responses, and Codex build and measure their actual candidate requests only after this copy. Structurally current hash-consistent retained data can therefore fail at actual primary use for invalid identity or URL, exceeded head byte or line limits, an oversized canonical envelope, or changed data during settlement, but formatting differences alone on unmarked rows do not fail and no startup audit or durable normalization occurs.

### Workspace search and read

Agent `read`, `glob.directory` and `grep.path` accept native absolute filesystem paths, including ordinary process-accessible files outside the project. Native relative paths default to the project root and still reject parent segments; explicitly named ordinary symlinks may resolve outside it. Native filenames retain colon, percent, question-mark and hash punctuation. Filesystem scoped URLs encode native segments: literal `#` and `?` become `%23` and `%3F`, while literal `%23` becomes `%2523`. Parsing separates raw query/fragment syntax before decoding each segment exactly once; decoded punctuation is filename data, not URL syntax. Filesystem resolvers reject raw query/fragment components, including empty `?` or `#`, and retain exact dot-segment, separator, malformed-escape and authority restrictions. Logical record queries and record/card identity grammars remain separate and unchanged. Native and `system:///` spellings apply identical secret/private-source admission to lexical and resolved identities before content access. Known credential sources and generic `.saivage` namespaces remain refused; explicit contained `project:///`, admitted `tmp:///`, read-only `work:///` and logical `record:///` retain their resource contracts. Named callers, including admitted global callers, can use `tmp:///` for text read and search with the selected workspace grant and ordinary path admission, without a card binding. Physical paths never manufacture record observations. [Managed card workspace addresses](#managed-card-workspace-addresses) have their own admission; `cardwork:///` adds no image or operator Files address form.

Direct ordinary build/dependency files are readable. Recursive discovery and directory listings exclude fixed dependency/build/cache and `.git` entries independently of secret-path refusal. Recursive traversal does not follow encountered directory symlinks; explicit symlink roots resolve only where the scheme permits them, never under `cardwork:///`. External native search results use absolute paths; project-native results remain project-relative. Glob matches relative to its selected root or displayed path; grep retains include filtering. Missing/permission errors, metadata/directory behavior, binary refusal, inline size bounds and UTF-8 continuation remain the owning tool outcomes. Admitted workspace file text is decoded directly, not masked before packing. Ordinary outbound projection of result data preserves strings; it does not replace the raw-content admission checks before provider delivery and durable tool-result publication.

An explicit URL need not yield a reusable URL in `path`. For both card and global callers, `tmp:///` reads (including line pages) and direct or recursive search hits display `.saivage/work/cards/<id>/tmp/…`. Even a complete display is refused as a native read path, and display normalization can change separators. Continue the same search or read with the original `tmp:///` input. For a follow-up read, use the known `tmp:///` file URL or append independently known exact child segments, encoded once, to the original scoped directory URL. The display alone cannot establish those segments.

Cardwork listings and recursive searches enumerate each visited directory once as raw names only. They omit entries and subtrees whose native basenames do not round-trip as UTF-8 or cannot be encoded as canonical Cardwork segments. A genuine U+FFFD name is not a substitute for invalid bytes. Names rejected by encoding are not joined, classified, read or emitted. Encodable names still pass visibility checks and are classified without following symlinks; enumeration and admitted metadata errors fail the operation rather than reporting partial success. Match paths are separate from result locators, which are built from the exact admitted native components. Listing or matching a name does not waive raw-file content admission.

`glob` and `grep` accept strict optional `position:{item_index,item_byte_offset}`, `response_bytes` from 512 through 32,768 (default 32,768), and `max_results` from 1 through 1,000 (default 200). Each call performs one complete fresh read-only traversal of its eligible discovery domain, counts the exact total, retains only the contiguous candidate window beginning at `item_index`, and returns `matches:{total,position,returned,next,items}`; it writes no stash or other result artifact. Copy `matches.next` unchanged for the same query and stable input. A consumed nonzero item offset must name an existing item, be strictly below its complete projected canonical-JSON byte length, and lie on a UTF-8 boundary; terminal zero-offset positions return a measured empty page. Filesystem traversal is depth-first with sibling names ordered by explicit JavaScript string comparison, and declared record filenames use that same order. Record scope reads only effective current declared records; work scope reads supported process/stash/work paths. Glob data is `{matches}`. Grep data is `{matches,content_truncated,max_line_chars:2000}`; `content_truncated` concerns only eligible line suffixes beyond the searched 2,000-character prefix, previews remain at most 500 characters, and it does not describe collection completion. Stable-input continuation is not a snapshot guarantee, and current search bounding does not promise that compaction will never occur.

To read around a `grep` hit, a caller with the `read` grant can reuse a complete returned `path` that is itself an admitted file address, including a canonical `cardwork:///` URL. For a tmp hit, use the hit's line number with the known `tmp:///` file URL, not the displayed path. Select an inclusive interval around the hit's line with `position:{kind:"lines",start_line,end_line,page?}`. Both endpoints are required positive safe integers, with `end_line >= start_line`. A line position applies only to ordinary admitted text files in `auto` or `text` mode, not to metadata-only reads, directory listings, or logical records. It does not change path admission, raw-source exclusions, the existing binary heuristic, or the 10 MiB inline file limit. For text above that limit, a `too_large` observation contains no lines. It reports `total_bytes` from stat if the initial size exceeded the limit, but omits `total_bytes` if the bounded read itself detects more than 10 MiB.

Line numbering starts at 1. LF ends a line; one preceding CR is dropped only for CRLF. Lone CR, a UTF-8 BOM, blank lines and unterminated final text are preserved. Empty input has one empty line, and a trailing LF adds a final empty line. Selected text decodes as UTF-8 with replacement for malformed bytes, without grep's search or preview clipping.

The line page is returned as `{path,lines:{total,position,returned,next,items}}`. `lines.total` counts existing lines within the requested interval, not all lines in the file. A start past EOF produces an empty terminal page. Whole items are `{line,text}` with absolute file line numbers; oversized items can be `JsonSlice` fragments of the complete canonical JSON item, not slices of raw file bytes or of `text` alone. A continued fragment, including the final fragment on a page with `next:null`, is not itself a complete line. `returned` counts items on this page, including fragments. The existing `response_bytes` range (512 through 32,768, default 32,768) caps the complete settled success, including path, page fields and framing, even for an empty or too-large observation.

Omitting `position.page` starts at `{item_index:0,item_byte_offset:0}`. Both fields are nonnegative safe integers. The index is zero-based within the selected interval; a nonzero offset must lie on a UTF-8 boundary strictly inside the indexed item's canonical JSON bytes. An exhausted index with zero offset yields an empty terminal page. A non-null `lines.next` is copied unchanged into `position.page` with the original input address (including the original `tmp:///` URL for tmp files) and the same endpoints. It is not a directory-listing position or a text byte offset. Each call observes fresh bytes, so after an edit the same continuation may fail or refer to different text. A line page produces no record observation or new GC receipt authority.

The optional exact project-root file `.saivage-search-ignore` defines additional project-directory exclusions for recursive native glob/grep discovery resolving inside the project (including absolute and aliased roots) and `project:///` discovery only. External native searches do not discover or load another project's policy; explicit `system:///` retains its policy exemption, not a confidentiality exemption. Saivage direct-reads that file once per project-directory search. Absence and an empty/comment-only file add no exclusions. The file is fatal-decoded as BOM-free UTF-8: malformed UTF-8 and any leading UTF-8 BOM fail the consuming search through the ordinary bounded expected-failure result. Lines accept LF or CRLF, trim surrounding whitespace, and ignore empty lines and full-line comments whose first non-whitespace character is `#`. Every other line is one literal project-root-relative slash-separated directory path. It has nonempty segments and no leading/trailing slash; `.`, `..`, repeated separators, backslashes, colon, control characters, glob characters `* ? [ ] { }`, and leading `!` are invalid. There are no inline comments, escapes, negation, URL/absolute forms, existence checks, or Git/`.gitignore` inference. Invalid syntax reports the policy filename, fixed reason, and line number without policy content; non-absence read errors and decoding errors likewise fail rather than enabling unrestricted traversal. The file is never repaired or rewritten by a read.

For normalized project-relative directory path `p`, entry `e` excludes `p` exactly when `p === e` or `p` starts with `e + '/'`; matching is literal, case-sensitive, and always anchored at the project root. The walker tests the requested starting directory and each descendant directory before its first enumeration. An excluded starting directory returns an ordinary empty successful page. A configured path that currently names a regular file does not exclude that file. Existing fixed/security exclusions remain independent and cannot be relaxed. Explicit regular-file glob/grep, all `read` operations including exact files beneath excluded roots and `.saivage-search-ignore` itself, nonrecursive directory/Files browsing, and `record:///`, `tmp:///`, `work:///`, and `system:///` search do not load or apply this policy. Required tracked or untracked fixtures remain discoverable only when projects keep them outside excluded roots; mixed artifacts directories must not be excluded wholesale merely to shorten search or conceal failed evidence. Policy content is part of stable input for continuation, and a later invocation observes edits without restart, cache, generation, retry, or cross-call stabilization.
`read_record_version(card_id, record_name, version)` follows committed accepted predecessors to exactly the accepted document version from the immutable record URL's `v=N`. Accepted document versions are consecutive from 1, independent of mutable head/draft revisions; absent accepted selectors are not found. It returns the selected acceptance's immutable identity/content/hash and `<version_url>#entry=<entry_id>` locator unchanged across pages. Current mutation results instead expose `revision`, reusable `current_url`, and nullable `accepted_version_url`, never an immutable draft URL or `head_entry_id`.
Diagnostic, control-action, and agent-session tool result bodies remain arbitrary and are bounded only when exact compaction materialization and request admission admit a subsequent provider request. Process results instead use the strict bounded contract and primary-only copy above.

## Compaction construction and exact provider admission

Restart isn't compaction: it makes no provider request, summary attempt,
progress event or retry. Subsequent refine starts without accumulated prose,
using retained protection and facts, new sources and current orientation.
The restart warning remains in primary projections even on immediate
compaction. Protected input isn't expendable for fit.

For the next live autonomous parent input with `restart_child_conversation`
(shipped Lean Manager), a direct primary refusal returned by `activate_card`
appears as an ordinary tool result while uncovered. If compaction, including
declared omission, covers that result, one synthetic user item quotes the
same safe return after record supplements. Coverage uses the result row ID,
not summary prose. The quote isn't refine orientation, a durable row or
interruption recovery. Refresh, preventive compaction, local admission,
authoritative recovery and pinned retry preserve that selection for this
input. Fresh, candidate and published projections account for the applicable
form before fingerprinting, reduction, size limits and exact serialization.
Failure to fit takes the normal failure path, never a stripped send.

### Which successor qualifies

A **provider candidate** is a choice of where to send a request. A
**successor proposal** is a possible replacement for the current conversation
segment. A cut divides the history into a prefix to cover and a suffix to
retain verbatim. Each summary **fold** replaces the accumulated summary with
one incorporating more source. It doesn't publish a segment. Even a very
short summary may leave a large suffix, protected instructions and images.

Compare the complete prospective projection with the input, not just the
two summaries. The estimated message token count drives preventive work
and provider context recovery. Local size recovery compares image-aware
accounting bytes instead. Image accounting includes encoded part weight and
raster reservation; text-only accounting is unchanged. The **trigger** is
the preventive target, not the **hard ceiling** for message capacity.

For ordinary complete, valid proposals, try the [preferred cut then the
furthest legal cut](#source-endpoints-and-candidate-selection) if distinct:

| What starts compaction? | What qualifies? | When does the search stop? |
| --- | --- | --- |
| Preventive: estimated message tokens **≥ trigger** | Strictly fewer estimated tokens and **≤ hard ceiling** | Stop at the first qualifying estimate **≤ trigger**. Otherwise choose the smallest qualifying estimate, even above trigger. |
| Authoritative recovery: provider reports input context exhaustion | Strictly fewer estimated tokens | Take the first reduction. |
| Local exact admission: a size-fixable local rejection | Strictly fewer accounting bytes | Compare qualifying proposals and take the smallest byte count. |

Both minimum comparisons break ties toward the furthest cut. For example,
with a trigger of 900 and a ceiling of 1,000, reducing 980 estimated tokens
to 920 qualifies preventively but leaves reason to try a further cut. At
900 the search stops. If accounting bytes stay unchanged, **neither** reduction
qualifies for local recovery. Even a byte reduction doesn't prove that the
new serialized request will pass exact admission.

Only a known publication selects a successor. [Failure and omission rules](#summary-cancellation-refusal-and-declared-omission)
distinguish keeping an earlier qualifying proposal from trying a declared
loss of narrative, which takes the first qualifying cut rather than a minimum.

### Capacity arithmetic and frozen preparation

The [compaction settings](#compaction-settings) supply utilization `U`,
trigger fraction `T` and tail fraction `F`. For a provider candidate declaring
context window `C`, output limit `M` and exact positive configured output
request `O <= M`, usable input is `I = floor(U * C) - O`. Binding excludes
missing limits, unsupported output requests and nonpositive `I`, then freezes
the maximum eligible `I` for each participating route. Output is never clamped.

Preparation validates positive static capacity. With static estimate `S`,
the message trigger is `floor(T * I) - S`, the message hard ceiling `I - S`
and the source-tail target `floor(F * I)`. The last guides where to cut,
not whether the resulting projection qualifies.

Prepared stable card context contains canonical `{cardId,cardType,title}` orientation, the complete selected current-node text and actual parent direction where present. It contains no node-entry bootstrap body. Each newly armed initial/tool/corrective logical operation consumes current accepted bootstrap and declared records once per distinct name, after exact deferred invocation admission. Its immutable record blocks then remain fixed through preventive/local/authoritative compaction, admission and pinned/transport retries. A subsequent logical operation may select B in place of A without changing the role/tools/node/parent. Globals retain bounded ordinary preparation without automatic card-record feeding; confirmed restart is model-free. Tool effects, canonical results and broadcasts remain outside retry seams.
Current-node text creates no new durable row. Previously written node-looking text remains unchanged, unrecognized ordinary history and can still appear in suffix or accumulated summary; exact textual duplication does not make it current. Measurement uses the actual node block after marked-text projection. An oversized node fails admission rather than being truncated or compacted away.
Tool-result and repair continuations retain the activation's exact prefix, tools and stable blocks while refreshing source input ID, canonical projection and the new logical operation's record blocks and projection inputs together.
Compaction and pinned retries reuse the frozen inputs. Each new primary projection
rechecks visibility against its own suffix, including prospective successors.
Restoring data counts toward reduction and admission and may prevent either.
Transport retries reuse admitted bytes. Refine uses ordinary record prompt source,
not write references or primary supplements.
Application composition retains candidate identity only in the summarizer's fixed one-candidate invocation route; runtime/Analyst policy, prepared policy, compactor arguments, and prompts are identity-free.
The singular `ConversationLLMActor` requires prepared input for every persisted named-agent provider turn and rejects an unprepared call before transition or persistence.

Structural workflow compilation remains provider-independent. After canonical
admission, startup binding derives the distinct participant set: selected global
Oversight **even when scheduling is disabled**, selected internal Analyst unless
startup mode is external-only, and every actual agent node in every selected graph.
Action nodes acquire no model. Each participant needs at least one capability-compatible
configured candidate with positive usable input. Missing limits and output-ineligible
candidates do not inflate the maximum. Unused catalog agents are exempt only when
they are neither selected globals nor selected graph participants. External-only
mode omits internal Analyst model binding, not its structural declaration, required
index/history or startup settlement. Binding uses the same immutable Registry
snapshot as candidate admission and performs no credential, availability, auth or
network probe.

For a participant declaring `reasoning_effort`, every member of the resulting
capability-compatible chain must use `openai-responses`. Binding checks effective
protocols before numeric capacity exclusions. Even a later Chat or Codex fallback
that contributes no capacity fails startup; binding never prunes it. Structural
save and offline init do not perform this check.

### Self-contained successor and protected context

Compaction replaces one validated current conversation projection with a strictly smaller known-published successor and never rewrites an append-only body.
The successor segment's compacted genesis is self-contained. Its accumulated history is exactly nonempty `summaryText`, ordered `protectedPrompts` with original exact message and first-extraction `{segmentVersion,rowIndex}` coordinates, and `requiredModelFacts` with two nullable bounded recovery/refusal slots plus required descriptor-only `latestRecordObservations`. Observations retain original source coordinates/time, not body/template copies or new occurrences; their internal retention does not require a model-facing ledger. Their size grows with actually observed record/view keys; no eviction or fixed-memory guarantee exists. Genesis retains identity/session/version/time, `source:{version,filename,covered_through_message_id}`, and explicit continuation: `between_rounds` or `inherited_open_round` carrying only the validated marker ID, canonical input UUID, and active initial/repair segment kind. The index compacted entry retains exactly `kind`, `source_version`, `source_filename`, and `covered_through_message_id`; exact index/genesis agreement and predecessor-catalog checks remain strict. Physical suffix rows and continuation, not original-tail metadata, govern current messages and round continuation. The protected list size is variable and may grow without a configured bound.
The successor identity is preallocated once; the validated candidate and the published genesis share that exact identity and timestamp, and the returned in-memory projection is exactly the published one.
Publication-unknown escapes unwrapped before any append-error conversion.

Compacted genesis is the sole self-contained prior-history input to the next compaction: generation N+1 consumes inherited summary, protected prompts, and required facts before newly selected source components and never opens a predecessor body for current projection. The owning read validates strict row policy, session, unique/disjoint IDs, ordered coordinates, and source-version bounds. Publication's existing fresh source read checks current selection and cutoff, validates a nonempty contiguous source prefix with complete tool/private bundles in exact source order, compares the exact derived protected records including content/coordinates, derives latest required facts, and builds retained rows directly from that source suffix. No serialized group proof or checksum lineage remains.
One call-local sequential refine accumulator owns a genuinely nullable accumulated summary: it is initially the inherited summary or null, and every successful content-bearing call returns its complete replacement.
`EMPTY_COVERAGE_SUMMARY` is candidate-facing text for structural-only coverage with no inherited or current-segment summary material; it is never stored as the accumulator, labeled as prior history, reduced, or sent to the provider.
A structural-only increment advances exact call-local coverage without provider I/O, carries genuine nullable accumulated semantic history unchanged, and uses `EMPTY_COVERAGE_SUMMARY` only when no accumulator exists; the resulting candidate remains subject to ordinary prospective validation and strategy acceptance.
Recovery/refusal slots are derived newest-only from inherited slots plus newly covered rows. Ordinary refine folds a superseded slot's historical meaning into the accumulated summary before replacement; local declared omission does not preserve that superseded narration. Unchanged slots are carried without re-summarization, and each recovery/refusal slot is bounded so neither code-owned text nor marker list grows across generations. Separately, record observations fold inherited and actual current observations by source order per card/record/view, with original coordinates/time and no body/template text. Their retention is independent of prompt protection and can grow with observed records.
Each projection selects at most one recovery warning and one refusal replanning notice. Refine projects only the new increment. When a new interruption supersedes `latestRecovery`, ordinary refine also includes the old interruption once as `superseded_recovery_notice`, historical source attributed to the old activation input ID rather than a second selected warning. A covered refusal locator remains resolvable to the synthetic compacted fact only while it is the latest covered one, and a superseded older marker is no longer a current-transcript locator.
Removed raw provider-response bytes are unavailable and never reconstructed.

### Source endpoints and candidate selection

Only successful compaction over a validated atomic source prefix removes that prefix from the active suffix; no durable coverage attestation is required.
A `summarizer_only` or `evidence_only` bundle below the trigger remains selected for primary projection even after its round closes. Closure alone changes only eligibility. Sharing marked wording within a request never covers a row or changes the source groups.
The logically open round is never treated as complete because its physical rows are all observed. Explicit open-round inheritance may publish an empty physical tail after strict structural selection of every currently safe settled row through ordinary semantic refine or declared local omission. The entire outstanding turn remains in the exact tail, including its private row and any successful result prefix.

Both snap modes, sequential refine coverage, local omission and successor
publication use exact contiguous source prefixes ending only at safe boundaries.
No cutoff separates a private row from its text or falls anywhere within a tool
turn. Refinement can pack or slice semantic components but accounts for each
settled member once in request order; a component boundary does not authorize
partial coverage.
Before construction, the preferred endpoint accounts for all canonical agent-session conversation rounds, including the newest open/inherited round, against the source-tail target `floor(I * tail_fraction)`. Rounds are defined by exact `activation_open` markers: the next marker closes its predecessor; they are not provider calls, tool continuations, or card lifecycle activations.
When the newest round's estimate is at most the target, selection walks backward retaining wholly fitting newest rounds. At the first older straddler, `keep_straddler_verbatim` retains that round whole and `compact_straddler` covers it whole, then selection stops. No older round is partially split. The desired covered prefix includes the preamble and earlier rounds; this branch uses that exact boundary only if safe, otherwise zero.
Only when the newest round exceeds the target, selection walks its rows backward, retaining the newest suffix until its existing token estimates reach or cross the target. The crossing row is retained whole; exact equality stops without adding another older row. At zero target the desired suffix is empty. The desired prefix includes all earlier rounds/preamble and the older part of the newest round, then snaps backward to the greatest validator-owned `safeSourcePrefixEnds` count at or below it, or zero. Both snap settings use this same conservative interior policy: tool call/result and private/visible bundles are never split, so a large atomic group may retain more than the target or the entire newest round. Existing zero-token structural/private estimates remain unchanged.
Compaction selects at most two distinct positive increasing safe endpoints: this preferred endpoint and the unchanged furthest legal closed/open atomic fallback. Empty inherited rounds contribute no artificial endpoint. Equal, absent, and zero endpoints are omitted; no endpoint ladder, all-cutoff array, intermediate-summary search, or candidate memo exists. Both endpoints advance the same accumulator over one contiguous prefix, consuming only newly covered rows with the genuine accumulated summary; repeated compaction consumes only current segment and inherited genesis. The source-tail target is a preference, not a capacity or retention guarantee: summary output can force fallback covering the whole settled tail, or construction can fail. No API, configuration, schema, or durable-format change or reset is required by this selection policy.

At each endpoint the [strategy comparison](#which-successor-qualifies)
uses the complete proposed successor. A later eligible output, size or
capacity failure need not destroy a qualifying proposal already built.
Infrastructure, protocol, cancellation, invariant and evidence failures
never use a retained proposal.

### What a fold receives

Every ordinary refine request contains, in order, the dedicated replacement-summary instruction, every selected frozen prepared current block labeled `prepared_context`, every currently selected protected instruction labeled `protected_instruction` as read-only orientation, the genuine accumulated history when present, and labeled new source. Static agent instruction is not duplicated. Protected rows remain in atomic source-prefix validation but are excluded from summary source. A later false occurrence of an exact key releases only the older inherited occurrence; ordinary refine includes it as `released_protected_instruction` source once on the first demanded successful positive advance, while the new occurrence remains orientation whether covered or still in the tail. Declared omission may discard the released older occurrence's compactable narration instead. Anonymous false occurrences never replace one another. Without a positive legal endpoint, release alone publishes nothing.

The shared instruction for normal and corrective folds asks the summarizer to preserve attribution, actual work and decisions, unresolved uncertainty, evidence references, important unrecorded information, and still-applicable requirements. It distinguishes proposed from executed and draft from accepted or approved, and states that a final success from sequential newline-separated commands does not prove earlier commands passed (`pipefail` concerns pipelines). Preservation-first condensation prioritizes final applicable decisions, settled effects, uncertainty, original ownership and useful evidence anchors: superseded operational chronology may collapse only if the next authorized action remains unchanged, retaining distinct failure classes, failed-check qualifications and immutable release/source identities where needed.

When the supplied history establishes a consequential prior omission, both passes call for the replacement to describe its known scope and remaining uncertainty alongside independently supported later results. The gap supplies no evidence of missing events, effects or authority. Condensation, silence, a cutoff, a split source range or structural coverage alone proves neither loss nor completeness. This guidance adds no completion-validity condition or fidelity guarantee.

For ordinary direct refine source with `instruction_origin:'workflow_prompt'`,
`source_kind` is `workflow:text` for `text`, `workflow:repair` for `model_repair`
and `workflow:record` for `record_prompt`. Without that origin, even a direct
`model_repair` gets `message:direct`, which identifies neither a human nor a
runtime author. Every range and repeat retains the occurrence's own source ID,
kind and role. Label bytes count toward admission and can shift range boundaries.

Compaction selects and covers a tool call and its result together. Splitting
projected text across folds never establishes partial coverage. Evidence-only
content uses its evidence projection, and private result bytes never enter
summary source. For other unmarked exchanges, refine uses two ordered text components:
projected arguments followed by the exact settled result string, including any
ordered text-only `content`. Either component can span folds. The exception is
a successful result with an image block in `content`: the projected arguments,
result metadata and all ordered blocks travel together in one indivisible component.

For marked source, `part=i/n` numbers both marked units and intervening
plain parts from one within the original source or field. Marked tool results
keep projected arguments and the result without guidance, followed by decoded
`field=guidance` parts with the same result identity. With images these travel
as one indivisible group. Prepared and protected orientation keeps its labels
and coordinates and cannot split across requests.

Each probe, fold and correction starts a fresh comparison. Prepared orientation,
protected orientation and historical source are distinct; original role and
per-tool scopes still apply. Only a complete marked part present in this
request can stand for a later equal part. The latter keeps its own attribution
and an empty body labeled `repeat_of_order=N total_bytes=B`, identifying the
first body's request order and full UTF-8 length, not repeating its event or
outcome. It claims no verbatim range. A partial range, including a suffix,
an inherited summary or a previous probe cannot supply the body.

### Packing a fold for exact admission

For literal text the packer labels each immutable projected component with identity/kind, exact UTF-8 byte ranges at code-point boundaries local to the part when partitioned, total bytes, and `omitted_source_bytes=0`, without a source-component checksum; empty components carry an explicit empty range.

1. Try whole-component prefixes at geometrically growing widths, clamped to the remaining count, until EOF fits or an endpoint rejects. Bisect widths to the greatest fitting whole prefix. A cursor inside text starts with that component's remainder.
2. A rejected duplicate reference flushes the fitting prefix without probing a partial duplicate; the next request compares afresh. Only the next rejected splittable nonempty text component is refined: test its next code point appended to the fitting prefix, then double and bisect code-point endpoints to the greatest admitted range, reusing the known rejected whole endpoint.
3. A rejected minimum, empty component or indivisible image-bearing component flushes the fitting prefix; without one, it fails capacity. Images and their accompanying ordered text/metadata are never split or skipped.

Resolving same-request references and joining ranges and parts in order reconstructs each projected text or guidance field without gaps or overlaps. The exact winning input and admitted serialized body/hash are retained, without accumulator-side regeneration; existing service re-admission verifies the hash before send.

Every probe includes actual wrappers, escaping, range-label digits, prepared orientation, genuine accumulator, and requested output through the real serializer. The fixed summarizer independently uses `I_s = floor(U * C_s) - 2000`; the primary route ceiling never constrains it. The successful packed admission carries that same configured U with its serialization/hash through normal, split, and corrective folds, production composition, and service admission. Send checks the one candidate's retained request hash against that admission and uses unchanged bytes, without another margin or repacking. Prepared orientation and inherited summary are never split, trimmed, or hypothetically reserved. A representative production-composition test covers the 1,050,000-token Astra preparation and 120,000-token Sol summarizer case at `U=.80`, including full-window source, both endpoints, correction, strict coverage, and the unchanged 16-call ceiling; this is mechanical feasibility evidence, not a universal compactability, provider-token, quality, or latency guarantee.

The [retained offline fact/action evaluation](https://github.com/salva/saivage-v3/blob/HEAD/tests/fixtures/compaction-semantic-quality.md) separately reviews one frozen summary against bounded independent source evidence. Its observed judgments, authored C01 continuation controls and mechanical regression evidence are distinct; none establishes newly generated or changed-model summary fidelity or strengthens runtime quality guarantees.

### Summary cancellation, refusal and declared omission

Cancellation is observed with its exact reason before `compact()` reads or prepares source, before each accumulator advance and send, at component-range construction boundaries, and before and after each whole/fine serializer probe. These synchronous fences do not make serialization interruptible by event-loop cancellation or promise a responsiveness deadline. One `compact()` permits at most 16 logical refine invocations across normal folds, both endpoints, and the single optional corrective regeneration. Immediately before each invocation it checks abort, admission, and the ceiling, increments, then sends; a needed seventeenth call is not made. Ordinary Invocation Service transient attempts remain internal to one logical invocation.
Every strictly increasing advance computes its next summary, inherited-fact fold markers, and cutoff transactionally and commits that call-local state only after the entire advance succeeds. A correction regenerates the failed fold or the latest completed genuine fold from its pre-fold inherited summary, unchanged orientation and exact ordered source ranges and images. Only the instruction opening changes: a fixed explanation of the reason and a 6,000-byte aim replace the ordinary opening. The request includes neither rejected output nor error details. It uses the same candidate, a fresh UUID and fresh exact admission. Failed corrective admission spends the allowance without a send. A corrected inherited fold retries a blocked next-minimum-range probe from the same unconsumed cursor. After each successfully validated fold is recorded complete, cancellation is observed again before packing resumes.
Failure leaves the preceding committed advance state unchanged. Eligible output/model/size/capacity exhaustion may select an already completed qualifying candidate; all other failure classes terminate exactly. Invocation and progress accounting is not rolled back: admitted invocations and started folds remain counted, while only successfully validated folds are recorded complete.
Summary exchanges retain the internal evidence ID `internal:compaction-summary:<sha256-of-source-session>` and internal `internal-compaction-summary` label, but are physically stored in the known canonical source session's provider-exchange stream, not in an internal conversation or the app log. They are not configured agents, never enter Agent inventories, and remain separate from primary provider-attempt state.
Each logical summary request has a fresh input UUID and independent zero-based index sequence. Its owner publishes each intermediate failure before continuing and any remaining settlement before propagating cancellation, converting a refusal or validating completion. No summary exchange links conversation output or emits a primary freshness hint.
Refine calls execute sequentially, with at most one summarizer provider call in flight. One correction is eligible only for empty/tool output, Chat `length`, actual typed provider output-token capacity, a completed fold blocking the next minimum range, or a final no-reduction/residual-capacity obstruction. Actual provider input capacity gains no correction. Exhausted owned result validation, construction capacity/fold limit, actual typed provider output/input capacity, and completed nonreducing/over-hard-ceiling candidates permit a qualifying completed candidate or local omission. The same narrow decision applies at endpoint and final-correction boundaries. Cancellation, transport/auth/rate-limit exhaustion, unknown/parse/protocol, configuration/capability/invariant, strict source/image/projection/freshness, internal-summary admission-integrity and evidence errors permit neither retained success nor omission; capacity-like prose or nested causes grant no eligibility.

#### When summary attempts stop

The first actual typed summary `content_policy` (including `cyber_policy`), exact `isPromptPolicyRejection` flag, or typed completion `content_filter` ends summary attempts immediately. There is no identical policy retry, correction, prompt change, range search or model/route failover after refusal.

`SummaryPolicyRefusalError` carries the exact summary request UUID and original cause; only actual provider-attempt failures and typed completion validation produce it, not prose or recursive cause searches. The summarizer captures the provider outcome separately, publishes its real exchanges exactly once outside refusal/construction catches, then converts eligible refusal. Successful filtered completion retains its actual successful-exchange metadata. `SummaryEvidencePublicationError` retains the exact publisher exception as cause so even a misleadingly typed exception cannot become fallback eligibility; unknown publication escapes unchanged before any follow-up or progress cleanup.

The fixed summary candidate uses the ordinary outage schedule and separate four-failure finite budget. Qualifying outages can repeat the same packed summary bytes/hash/UUID indefinitely inside one logical call. The shared bound remains 16 logical calls and one correction, not 64 wire attempts. Outage retries add no completed fold, correction or omission eligibility. An outage followed by actual refusal permits only existing completed-candidate/local omission; auth, protocol or exhausted finite failure permits no omission. Primary triggering-context exchanges remain separate.

#### Declaring omitted narrative

Only when no qualifying completed ordinary proposal remains after an eligible
outcome does local omission try the selected positive preferred cut, then the
distinct furthest cut if needed. It takes the **first** qualifying proposal
even if the next would be smaller. It makes no provider call, repacks no
source, materializes no image, reads no history and adds no completed LLM fold.

The fixed nonempty notice declares the loss of covered compactable narrative
and all inherited compactable summary prose without semantic preservation.
It establishes no tool effect, completion, approval or authorization and
recommends only ordinary authorized source reads for missing context.
`EMPTY_COVERAGE_SUMMARY` is distinct. Prior indexed segment bytes remain
unchanged and accessible only through strict historical reads, not automatic
active recall.

Omission still preserves exact active protected occurrences and extraction
coordinates, newest canonical primary refusal and recovery facts, activation
input, marker and initial-or-repair continuation. Atomic bundles, unmatched
call and physical suffix remain subject to the same rules. The complete
accepted brief, full actual node, static instruction and tools stay frozen;
fresh source and one successor identity remain mandatory. There is no
permanent omission mode or maintenance-refusal slot.

Preventive local omission must strictly reduce complete prepared estimated tokens and fit the message hard ceiling; local exact admission must strictly reduce complete image-aware accounting bytes; authoritative recovery must strictly reduce estimated tokens. Ordinary candidate preferences remain unchanged. Only known successor and index publication returns ordinary `compacted` and permits existing exact primary admission or the existing single authoritative retry. A successful result carries nullable call-local `{summaryInputId}` refusal metadata: its existing invocation operation passes that to any later maintenance strategy in the same primary invocation, which skips summary construction entirely and uses only local omission. It expires with that invocation, not a new synthetic primary turn, durable latch or registry. A genuinely later new turn starts fresh. Maintenance is not task-safety classification or provider approval, changes no primary-refusal policy, and guarantees neither fit, semantic fidelity nor useful remaining context.

#### When nothing qualifies

No positive safe endpoint means no publication. If neither a completed
proposal nor local omission qualifies, distinguish the reason:

- Successful but nonreducing construction in authoritative or local recovery
  returns `no_smaller_projection`, never uncompressed continuation. Preventive
  failure to find a fitting reduction is a construction failure.
- Owned construction failures retain `CompactionSummaryConstructionError`;
  other provider failures retain their provider identity.
- The consuming actor handles a remembered summary refusal before generic
  provider or construction wrapping. Preventive and local-exact failed-refusal
  paths create no primary turn/error row. In authoritative recovery the primary
  context failure is already published without a link before compaction starts.
  Neither refusal nor success republishes it. Failed summary exchanges never
  become primary attempts.

An unresolved summary refusal on an autonomous card returns the strict
`compaction-summary-blocked` literal/schema with source session and summary
UUID through the ordinary BLOCKED path. Global failure returns the fixed-safe
error and settles its lease: Analyst appends the ordinary safe notice and
accepts a later explicit submission; Oversight settles failed and creates a
fresh check only at its later normal cadence. Successful omission does none
of that blocked settlement. Publication uncertainty remains fatal before
handoff, notice, lifecycle settlement, cleanup, reuse or retry.

### Exact context and compaction limits

<!-- saivage:value-contract:context-limits:start -->
```text
constant.analyst-orientation-max-bytes = {"unit":"bytes","value":8192}
constant.analyst-title-preview-max-bytes = {"unit":"bytes","value":128}
constant.tool-result-envelope-max-bytes = {"unit":"bytes","value":32768}
constant.summarizer-completion-tokens = {"unit":"tokens","value":2000}
constant.summarizer-output-target-bytes = {"unit":"bytes","value":12000}
constant.compaction-refine-max-invocations = {"unit":"logical invocations","value":16}
```
<!-- saivage:value-contract:context-limits:end -->

Compaction configuration, endpoint choice, estimates, prepared static context and
call-local refusal metadata are not persisted in genesis. Composed record facts
belong to the strict conversation contract, not the separate provider-evidence
envelope. The introducing contracts and source parent are in the historical
[record document0 format entry](../architecture/durable-format-changes.md#record-document-0-and-selected-node-templates-2026-10-18).
See the [current source baseline](../architecture/durable-format-changes.md#current-source-baseline)
for today's formats. Old/mixed data blocks. Adoption requires the separately authorized
complete reset or external offline workflow; equal text proves neither origin nor
authorship, acceptance or observation. No converter/backfill or binary-only downgrade
is supported. Configurable record initialization is delivered through
[selected node-entry preparation](#record-entry-preparation-and-acceptance-gates),
not immediate card-creation scaffolding. Source completion
authorizes no live action.

Preventive actor compaction assigns each visible row weight `max(1, ceil(UTF8-byte-length(projected visible content plus the existing aggregate structural text) / 4))`; `provider_private` rows have exactly zero actor weight, their marked visible projection carries the conversational weight, and protected bundles remain indivisible.
This row-derived weighting drives only the preventive threshold: it is neither complete-wire accounting nor fit proof.
Separately, each eligible protocol candidate builds and canonical-serializes its actual complete transport body once and measures `ceil(UTF8 bytes / 4)` plus raster reservation for each emitted image, so a Responses estimate includes private output bytes and full image data URLs present in that exact body. Image-incompatible candidates reject before unsupported serialization.
That complete serialized body is reused unchanged for admission, hashing, retries, and final send.
For every prepared ordinary, pinned, and retained-recovery request, each candidate compares this exact estimated input with its own `I`; equality fits. Any fitting candidates execute in original route order, while smaller nonfitting fallbacks are excluded and do not force compaction for a fitting larger candidate. Retained recovery membership never expands after compaction. The byte heuristic is deterministic and best-effort, not a provider-token fit proof; Codex intentionally does not transmit `maxTokens`, though exact `O` remains admission authority.
Prepared autonomous requests omit ordinary `modelParams.maxTokens`; their one prepared `requestedCompletionTokens` controls hard ceiling, candidate context/output admission, model authority, and the Chat and public Responses wire output limits.
Only genuinely absent utilization authority defaults to `0.80`, yielding `floor(.80 * C)-O`. Explicit prepared or unprepared utilization—including configured summary U below .80, above .80, or exactly 1—is retained unchanged in service limits and execution bindings. An unprepared summary carries its successful admission's U, not fabricated prepared compaction. The default is heuristic headroom, not a token-fit guarantee.
The Codex backend transport uses it for admission/options authority but intentionally serializes no output-limit field.

Every Invocation Service attempt, including retries and direct summarizer calls, unconditionally enters the shared runner with the candidate's `CandidateRequestPlan` as the sole request authority and observes cancellation before unconditionally verifying the hash of its canonical serialized bytes. Admitted execution declares either `primary` or `internal-summary` purpose; purpose is never inferred from an agent name, session ID, tools, or prepared context.
A hash mismatch raises the one internal integrity failure and performs no generic capability work, credential/auth-profile read or refresh, recorder creation, network or app-log write.
Invocation Service rethrows that same failure before classification, attempt or candidate accounting, indexing, availability mutation, wait, retry, failover, later-candidate credential/provider I/O, or publication.
After a valid hash, the shared runner performs exactly one generic capability check; mismatch likewise precedes credentials, recorder, network, and writes.
The selected closed protocol adapter then carries its credential requirement into delayed resolution, which performs no capability or protocol selection, and the exact planned bytes are sent and reused on retry.
The selected adapter directly consumes the successful fetched `Response`; the structured recorder retains status, usage, finish reason and terminal-tool evidence on success, and raw caught error evidence on failure, without buffering or capturing a raw response body.

For every started attempt whose success or error reaches the runner, the runner settles exactly one raw in-process exchange before returning or constructing recovery.
Indexes count recorder settlements, not HTTP sends. Cancellation across `await beginExchange` can settle one error with the exact owner reason before transport, with no HTTP submission or private capture. Cancellation before runner entry, admission or credential setup failure, sleep and recorder rejection add no settlement. Recorder failure propagates without retry.
The HTTP lifecycle records the actual opened response status independently of attempt exchange recording. An error exchange retains the raw caught name and message but takes its optional `response_status` and `error.status` only from the caught typed failure. Codex `body_read_error` carries the actual opened status, including 200. Codex `parse_error` and both request-local timer errors supply no typed status, even when recovery uses non-OK headers; an absent exchange status does not establish that no response opened.
An aborted signal relabels a caught in-attempt value as typed cancellation only when that value is identity-equal to `signal.reason`.
The request scope preserves exact abort-associated reasons across fetch/body APIs. If owner cancellation races with a request timeout before a failed outcome is delivered, the original owner reason wins only for that timeout/abort path; unrelated failures are not relabeled merely because the owner was later aborted.
The Codex parser rethrows the exact caught effective request-signal reason or any Error/DOMException named `AbortError`. If the request scope does not associate that native abort with its signal, an opened HTTP 200 gets `failed`/`protocol` in the HTTP lifecycle, but the attempt is independently `cancelled`/`abort`, not an owner cancellation or timeout, and is not retried. An unrelated ordinary failure while the signal is aborted stays classified by the operation that failed: `body_read_error` for a rejected read, `parse_error` for a failure processing delivered data.
On ordinary exits the parser releases its reader lock. Before natural EOF it requests cancellation with rejection handled immediately, without awaiting cancellation or draining the stream. Pending or rejected cancellation never delays or replaces a known completion or original failure; natural EOF does not request cancellation. Publication uncertainty escapes by identity before further classification, observation, retry or reader cleanup.
For owner cancellation of a recorded attempt, a direct Invocation Service caller performs no retry or availability mutation and retains the indexed raw exchange.
Once an ordinary or pinned attempt returns known success, racing abort does not erase that completion, private context, or indexed attempts. No late availability success update occurs after abort. A retained graceful owner persists known output and publishes evidence through its normal path, matching cancelled tool calls without executing or continuing them; there is no alternate publication path or completeness guarantee.
In contained production, normal actor output persistence and per-attempt projected owner-session evidence publication execute inside the admitted raw lifecycle callback before wrapper settlement and consumer delivery.
Immediate wrapper abort may abandon unresolved work; later runner settlement remains possible internally, but currentness fences every late outcome from actor persistence, provider-exchange publication, read-model hints, actor-level retry/reconciliation, and delivery. Revocation does not erase published rows or suppress fatal publication uncertainty.

### Native tool turns and primary admission

Chat, Responses and Codex omit tool fields without tools. With native tools,
`tool_choice: auto` permits `parallel_tool_calls: true` whenever at least one
ordinary tool is offered (including repeated calls of one tool), otherwise
`false`. Exclusive choice support remains a route prerequisite, not a forced
choice. The actual body determines admission and hashing; neither remote
acceptance nor use of batching is guaranteed.

Wire parsing checks every function member, never just a usable prefix.
Chat accepts absent, null or string `finish_reason`; absent, null or empty
`tool_calls` means no calls. Invalid wire types, including non-string
arguments, are parse failures. Responses requires `completed`. Codex requires
`response.completed` without contradictory status. It assembles by real
call/item identity, using output index order when supplied and otherwise
first declaration, not completion order. Consistent redundant completion
signals for one item do not make a second call. Ambiguous identities, mixed
ordering, collisions, conflicting finals or unfinished calls fail. Neither
native Responses protocol accepts explicitly incomplete final function items.
Active-credential checks cover every member and private output.

Before any primary message or declaration, including continuations, recovery
and pinned answers, the actor checks the original Chat finish classification
even if the displayed reason is hidden:

- With calls, only `tool_calls` or absent/null finish passes this check.
  `length`, `content_filter`, contradictory `stop` and any other explicit
  string refuse the whole turn, even a singleton with valid arguments.
- Without calls, `tool_calls` is a conflict even with prose. Other primary
  prose behavior is unchanged. Non-Chat successes use the absent classification.
  Internal summaries retain their separate completeness and correction rules.

A tool turn requires 1–16 native function calls in array order with distinct
nonempty string IDs within the input, nonempty string names and string
arguments. IDs and names are not invented, trimmed or coerced. `emit_result`,
any offered terminal and `restart_server` must each be alone, irrespective of
argument validity or availability of the reserved names. `activate_card` is
not a terminal. On a complete admitted turn, malformed JSON in a string or
schema-invalid arguments instead follow per-call rejection and correction:
an earlier mutation may already have run.

A parsed finish or structural refusal records one safe `model_issue`, not
raw arguments or metadata. The `ok` attempt keeps its usage, presented
finish, terminal-name observation and eligible filter diagnostic. Only the
issue ID appears in `assistant_output_ids`; the terminal error link is null.
There is no private replay row, declaration, dispatch, audit, confirmation,
result, hook, continuation, retry, fallback, policy marker or blocked outcome
from this decision. The card executor throws, Analyst adds its separate notice
and retains prior receipts, and Oversight fails the check, subject to existing
cancellation and fatal precedence. On admission, one attempt links all visible
call row IDs in order, never private or native item IDs. Usage is not repeated
per member. Terminal-name observation alone is not acceptance.

### Provider failure classification and transport completion

Provider input-context evidence is strict and structured.
`input_context_exhausted` requires the supported transport's exact direct code/type/param shape: an eligible parsed non-OK HTTP error object only when the actual response status is exactly 400, a failed public Responses terminal object, or a Codex error/failed event after a response opened.
Matching is case-sensitive; message prose, recursive/nested markers, malformed bodies, status alone, generic token language, and output-limit evidence do not qualify.
Responses `incomplete_details.reason: 'max_output_tokens'` is the distinct `output_token_limit_exceeded` failure.
Typed terminal evidence remains eligible after HTTP 200.
These direct provider failure classifications retain the actual HTTP response status; an embedded terminal status is classification evidence and never replaces transport evidence.
The durable lifecycle `blocker_cause: 'token_budget_exceeded'` is an independent current card-result value and remains unchanged.

The same direct classifier handles non-OK HTTP responses from Chat Completions, public Responses and Codex, and eligible Codex `error`/`response.failed` and public Responses failed terminals after a response opens. Only Codex terminals supply embedded status evidence; public Responses terminals do not. For failures without an exact overload alias, the first applicable decision wins:

1. Actual HTTP 401 is `auth_permanent` unless it meets the exact wrapped-overload rule below, in which case it is `server_overloaded`. Eligible embedded 401 is always `auth_permanent`.
2. Actual HTTP or eligible embedded 429, exact rate-limit evidence, or exact `usage_limit_reached` is `rate_limit`, retaining valid timing metadata.
3. Actual HTTP or eligible embedded 5xx, or exact transient markers, is `server_transient`.
4. Simultaneous eligible exact input-context and explicit content evidence is a fail-closed provider-protocol ambiguity; otherwise eligible exact input context precedes direct content-policy evidence.
5. Remaining HTTP or eligible embedded 403 or direct auth is permanent authentication; next comes the opened-200 prompt-policy rejection.
6. Valid retry/reset metadata alone is `rate_limit`.
7. An otherwise unclassified actual HTTP 408 or already-extracted Codex terminal 408 is `server_transient`, using the existing finite transient policy, not the request-local `timeout` category.
8. Otherwise the path's existing unmatched failure applies.

Within step 3 only, `temporary_service` qualifies a `server_transient` for
outage recovery. It requires actual model HTTP 502/503/504, the same unambiguous
embedded status in a supported Codex terminal, or exact case-insensitive direct
`code` or `type` of `service_unavailable` or `temporarily_unavailable` on a
model 5xx or eligible opened failure. A Codex `error` event's discriminator is
not an error category. `response.failed` requires a failed response with its own
error object. Status evidence must agree across the owning event, response and
error slots; stray nested status or a public Responses embedded status cannot
establish eligibility. A challenge, contradictory 4xx, content-policy evidence
or incompatible direct marker excludes this refinement without reordering the
classifier. Other direct markers may be absent, null or compatible transient
tokens. `server_error` and `internal_server_error` alone, bare 500/529 and
unclassified failed or cancelled responses do not establish an outage.

Thus bare model 503 plus Retry-After uses outage backoff, residual 403 plus timing remains terminal auth, and 408 with valid retry/reset metadata takes the timing-only rate-limit branch if no earlier decision applies. A Codex terminal 408 after HTTP 200 retains response status 200; the embedded 408 is classification and diagnostic evidence, not the transport status.

Direct provider Fetch rejection is classified locally from the original
transport evidence. The exchange and terminal failure use a fixed diagnostic
without the native rejection text or cause; cancellation and
publication-uncertainty precedence remain unchanged. A received response is
classified separately from its original evidence, with attempt-local exact
active-credential protection for outward failure displays before clipping.

Only a model fetch rejection or a rejected successful-response body read in
Chat or public Responses can refine `unknown` or `timeout` to `transient_network`.
An exact own data `code` on the rejection or its immediate own data `cause`
must be `ECONNRESET`, `ETIMEDOUT`, `ESOCKETTIMEDOUT`, `EPIPE`, `EAI_AGAIN`,
`UND_ERR_SOCKET`, `UND_ERR_CONNECT_TIMEOUT`, `UND_ERR_HEADERS_TIMEOUT` or
`UND_ERR_BODY_TIMEOUT`. No getters, deeper cause search, error prose, generic
`TypeError` or HTTP `network` observation supplies this proof. Existing typed
failures, aborts and request clocks retain precedence. Decoder, parser and
recorder exceptions cannot establish network outages.

On accepted ordinary output the attempt projects visible message text before
recording and publishing the completion. It matches only the exact nonempty
active credential, and omits affected display text if replacement cannot safely
remove it. A matched exchange finish reason becomes null. Primary admission
and summary control use the original Chat reason classified into an in-memory
tag, not the projected exchange value. Hidden `length` and `content_filter`
both preclude primary tool dispatch. For summaries, `length` still allows
correction and `content_filter` still selects the existing refusal behavior.
Exact HTTP 400 gates context eligibility only at the non-OK HTTP boundary; typed opened-terminal context evidence remains eligible after HTTP 200.
Direct content-policy evidence precedes residual embedded-403 authentication evidence, and every classified result reports the actual HTTP response status rather than an embedded terminal status.
Exact direct lower-cased `code` or `type` tokens `server_is_overloaded` and `overloaded` classify as `server_overloaded`, including supported Codex `error` and `response.failed` events received after an HTTP 200 stream opens; the exchange retains response status 200. For objects containing either alias, HTTP/embedded 401 or 403 and recognized direct auth take precedence, then 429/exact rate limit, then eligible context/content ambiguity, exact context, content policy and opened-200 prompt-policy rejection. Surviving alias evidence takes precedence over timing-only rate limiting or residual 408; generic 5xx/transient evidence is compatible. Retry hints alone, arbitrary prose, nested values and bare 503/529 do not establish overload.

The wrapped-overload rule applies only to an actual non-OK model HTTP 401 with no `WWW-Authenticate` header. A present header, even empty, excludes the exception. The original parsed response must have a direct `error` object matching either of these exact sets of own keys and values:

- Sole key `message`, with value `Upstream HTTP 503: Too many concurrent requests`.
- Exactly `type`, `code`, `param`, and `message`: `type` is `authentication_error`, `code` and `param` are both explicitly `null`, and the decoded `message` is exactly `authentication failed (status=503): {"error":"Too many concurrent requests"}`.

Key order and other outer response fields do not affect the match. String comparison does not trim, fold case, search elsewhere in the body or parse an inner payload. Retry/reset timing neither qualifies a nonmatch nor disqualifies a match; the earlier overload-alias/auth conflict decision still takes precedence, and other model HTTP 401s remain `auth_permanent` before timing is considered. The exchange retains status 401, not 503, and uses the existing diagnostic protections. Opened terminals, OAuth refresh and operator or control authentication do not use this exception. A match is a classification heuristic, not proof of upstream overload or a gateway format contract. It can enter the existing invocation-local, abortable overload backoff, with indefinitely repeatable waits at the cap and no guarantee of recovery.

Content evidence is limited to direct `code`, `type`, or message evidence for exact `cyber_policy`, `content_filter`, or the bounded supported phrases.
Generic policy/permission prose, 403 alone, and recursive JSON searching do not qualify.
A distinct factual protocol-error evidence value, `prompt_policy_rejection`, is attached only to an opened HTTP-200 terminal whose direct code/type is `invalid_prompt` and whose direct message contains the substring “your prompt was flagged as potentially violating our usage policy”, matched case-insensitively. Authentication, explicit rate-limit evidence, and earlier transient, context or content-policy decisions retain precedence. Timing-only hints and residual 408 come later. Plain `invalid_prompt`, nested data, wrapped exception prose, and other wording do not gain this evidence. Primary execution remains terminal for this protocol error.
For a classified `content_policy` failure on an ordinary or pinned attempt, the classifier selects the exchange diagnostic independently of private `providerResponse`:

| Source | Diagnostic message | Private `providerResponse` |
|---|---|---|
| Non-OK HTTP | Actual HTTP status in the fixed prefix, with at most 500 characters of presented direct `error.message` when it is a string | Exact response body read by the parser |
| Codex terminal SSE | Terminal prefix, presented code if available, and a presented direct string message from the selected error object or terminal payload if available | Exact parser-selected `dataText`, not the stream framing |
| Public Responses failed terminal | Fixed failure prefix with the presented direct `error.message` when it is a nonempty string | Exact complete JSON response body |

With image suppression, `providerResponse` is empty and provider body detail is omitted from the diagnostic. Refusal messages do not fall back to serialized response data or stringified objects. Request bytes are not refusal evidence. For a non-OK HTTP response, if a non-refusal diagnostic includes body detail, presentation is applied to the whole body before the detail is clipped to 500 characters. That bound does not apply to opened HTTP-200 terminal diagnostics. When body detail is not suppressed, the ordinary Codex terminal diagnostic falls back to the full presented SSE data selected by the parser only if the selected message value (`error.message ?? payload.message`) is `undefined`. A defined value is stringified and presented instead, even if it is not a string. Context/content ambiguity uses a fixed diagnostic without body detail. An opened HTTP-200 prompt-policy rejection keeps its selected diagnostic message and the factual `prompt_policy_rejection` reason. Neither `parse_error` nor `provider_protocol_error` carries a separate body preview. Attempt-local active-credential presentation and the final composed-message check still apply. Classification precedence, actual response status, and provider/account/model attribution remain unchanged.

Response mode is protocol-owned.
Chat Completions and public Responses request and parse one complete JSON response; Codex alone requests SSE and uses the incremental SSE line reader.
Every ordinary, pinned, and internal-summary provider HTTP request has one application-owned, code-fixed 120,000-ms inactivity window. It starts immediately before fetch, including the preheaders interval; headers alone do not renew it. Chat/public Responses and non-OK provider bodies renew it on each nonempty received body byte chunk. Codex success streams renew it only on a dispatched SSE `data:` output actually consumed, before application JSON handling, including EOF-dispatched data; comments, unknown fields, `event:` alone, and partial framing do not count. Empty `data:` remains malformed JSON and `[DONE]` before valid completion remains truncation.
A separate absolute 900,000-ms HTTP-consumption deadline starts immediately before fetch and never renews. OAuth refresh and model requests have separate bounded scopes. Expiry aborts only that request. Owner cancellation wins associated races, and an already-aborted owner prevents fetch. Only the exact request-owned timer reason qualifies, not its name or message.

Both clocks preserve factual model timeout evidence: the exchange records
`ProviderInactivityTimeoutError` or `ProviderRequestDeadlineError`; the single
HTTP terminal reports `timeout` with `inactivity` or `deadline`, actual status
if opened and `incomplete` for a stalled body. Private capture, when enabled
and eligible, retains `timeout` and actual opened status without partial body
diagnostics. Recovery is decided separately:

- Before headers or during an OK response, inactivity refines `timeout` to the
  `inactivity` outage cause. Absolute expiry is finite `timeout`.
- After non-OK headers, either clock uses the same HTTP classifier with the
  actual status, challenge and timing headers at failure and an empty body.
  Never reread or use partial bytes, even a plausible wrapper. Rate limits
  (including 429 and timing-only 408), permanent auth (401/403) and residual
  protocol rejection keep their normal decisions. Neither clock proves overload.
- For a resulting `server_transient`, inactivity uses the bare response decision:
  compatible 502/503/504 give `temporary_service`, not `inactivity`; residual
  408 and other 5xx are finite. Absolute expiry keeps finite `timeout` even on
  503. It never grants outage recovery. Neither timer permits a pin retry.

Known successful consumption ends the scope before recorder settlement, with no post-success timeout/signal check: later timeout cannot invalidate a valid completion or create a retry. Recorder and durable evidence publication failures retain their own authority, never provider-timeout classification.
Inactivity is not semantic progress or a minimum-throughput guarantee: a fragmented SSE event taking over 120,000 ms to dispatch can time out even while bytes arrive. Continuous bytes or valid nonterminal SSE cannot extend an attempt beyond the absolute deadline. Both timers end before recorder/evidence publication and on every exit; neither bounds an entire invocation or its recovery waits. Timers are event-loop scheduled, not a hard real-time guarantee. There is no configuration knob.
The Codex line reader's fatal UTF-8 decoder accepts CRLF, standalone LF, standalone CR, and valid mixtures, retaining a pending CR so chunk-split CRLF is one line ending.
Blank lines dispatch fields; EOF finalizes decoding, commits pending CR and a nonempty unterminated line, and deliberately dispatches one still-accumulated data event.
Comments and unknown fields are ignored.
The last case-sensitive `event` wins and empty/absent event means `message`; each `data` value removes at most one space after the first colon and values join with exactly `\n`.
Only exact normalized `[DONE]` is the sentinel.
The unchanged joined `dataText` is parsed once and supplies the event evidence for provider-declared `error` and `response.failed`; framing, comments, chunks, and line-ending spelling are not provider failure evidence. Malformed UTF-8 or JSON, invalid events or completions, and truncation remain `parse_error` with fixed parser messages that do not copy input fragments, identifiers or caught messages.

An ordinary rejection of the Codex body reader's `read()` is `body_read_error`, not a parse failure or provider-declared error. It returns no partial candidate. The exchange records the actual opened status and the fixed message `OpenAI Codex response body read interrupted.` even with private capture disabled. The message may append one allowlisted code in parentheses: `UND_ERR_SOCKET`, `UND_ERR_BODY_TIMEOUT`, `ECONNRESET`, `ETIMEDOUT` or `EPIPE`. Only an own data `code` on the rejection or on its immediate own data `cause` qualifies, in that order. This code is not provider evidence, a request-owned timeout or an attribution of responsibility. The rejection itself qualifies for outage backoff even without a code. Missing bodies, malformed data, premature EOF and early `[DONE]` are not rejected reads; `parse_error` retains finite standard retry without an availability update.

For an opened HTTP 200, `body_disposition` describes how consumption ended,
independently of the failure classification. Representative terminal observations:

| Example | `outcome` | `error_code` | `body_disposition` |
|---|---|---|---|
| Ordinary rejected read | `failed` | `body_read_error` | `incomplete` |
| Delivered chunk contains malformed JSON before EOF or a policy stop | `failed` | `protocol` | `incomplete` |
| `response.completed` with a valid response ID stops consumption before EOF, but there is no finalized tool call or completed assistant message | `failed` | `protocol` | `cancelled_by_policy` |
| Natural EOF with no completion or provider error event, or a parse failure while finalizing at EOF | `failed` | `protocol` | `consumed` |
| Provider-declared `error` or `response.failed` dispatched while finalizing at EOF | `failed` | `provider_failure` | `consumed` |

The lifecycle carries no native exception text or code. Provider-declared terminal failures retain their separate classification. Request-owned inactivity/deadline timeouts and owner cancellation retain `timeout` with `inactivity` or `deadline`, and `cancelled` with `owner_abort`, respectively.

The Codex parser validates every recognized output-text delta but never assembles deltas into returned text, and nested content-part/output-text done forms are not completion authorities.
Function items require a real nonempty string `call_id`, or, only when absent, a real nonempty string `id`; no identifier is fabricated or stringified. Argument deltas require a usable real call/item reference resolving to a pending function and a string delta; unknown targets, late deltas and malformed deltas fail at consumption. Aliases remain bound through completion. A self-contained completed function item can declare a call. If any call has an `output_index`, all must have distinct nonnegative safe integer indices. Otherwise first declaration sets order.
Provisional function names may be absent or malformed until replaced by a valid late completion name. Finalization selects the completion name when non-nullish, otherwise the stored name, and requires a nonempty string. Names are not trimmed or checked against a registry. Supplied arguments must be strings; finalization needs supplied or accumulated arguments. Repeated completion signals (including arguments-done then item-done) must agree on final name and arguments. Any supplied terminal output array must match the complete ordered function list. Conflicts fail as typed `parse_error` without exposing raw values.
Its message candidate is the latest complete assistant `response.output_item.done`, replacing any prior completed message in full.
Only `response.completed` carrying a non-null, non-array object `response` with a string `response.id` and, if supplied, `status: 'completed'` permits success; a malformed completion is a typed parse failure even when a message or finalized tool candidate exists.
`[DONE]` before that valid completion is typed truncation even with a candidate. At physical EOF the parser first processes any final dispatched event; if that processing neither completes nor reports a failure, the missing completion is typed truncation.
A pre-completion `error` or `response.failed` supersedes every candidate.
After valid completion the parser returns finalized tools before the latest message, or fails with `parse_error` if neither exists. It does not await physical closure or consume later framed or physical events.

### Local request admission and authoritative recovery

Primary admission, local readmission, pinned content-policy preflight and
authoritative recovery build the reasoning choice before measuring fit and
hashing the canonical bytes sent. Continuations, retries and admitted failover
retain the route override. Recovery rejects adding, removing or changing it
before retry. It changes neither candidate identity nor private replay rights.
Internal summary measurement and dispatch use the fixed candidate's own defaults
even for the same tuple, with temperature parameter 0 and a 2,000-token output
budget. The primary override never applies to summaries.

Ordinary primary execution uses one exact local admission state machine.
`InvocationService.preparePrimaryRequestAdmission()` walks one ordinary route pass once: for every candidate in configured chain order it resolves effective capabilities, calls the pure `supportsCapabilityRequest()` exactly once against the one immutable known `CapabilityRequest`, and builds/canonical-serializes exactly one immutable request plan per projection; each candidate then receives exactly one verdict after capability, declared-limit, positive usable-input, and exact-size classification are all known.
`admitted` requires conjunctively capability support, declared context/output limits, candidate output capacity, positive usable input, and exact estimated input no greater than that candidate's `floor(U*C)-O` ceiling. Explicit prepared or unprepared U is authoritative; only absence uses .80, irrespective of request purpose.
A failed capability match, undeclared required limit, insufficient output maximum, or nonpositive usable input is non-size-fixable `candidate_ineligible`; an otherwise eligible candidate whose exact serialized projection exceeds its usable-input ceiling is `projection_too_large`.
Aggregate no-fit is decided only after every route candidate is classified: at least one admitted plan executes only admitted plans in original relative order with reused serialized bytes; otherwise at least one `projection_too_large` yields `local_compaction_required`; otherwise `local_admission_failed`.
Capability-ineligible candidates neither cause nor suppress compaction—a fit-but-incapable candidate cannot block compaction needed by a compatible oversized one, and after the unchanged capability request re-classifies it ineligible again.
The verdict precedes execution; execution-time capability checking is only a fail-fast invariant reassertion of the immutable admitted plan, never a first decision, exhaustion, or failover event.
Both local outcomes are strictly separate from provider-reported `input_context_exhausted`, provider attempts, availability state, and recovery retries; neither is normalized into `ProviderTurnFailure`, `LlmTransportFailure`, candidate availability, a provider exchange, or a model issue.

On the first aggregate `local_compaction_required`, and always before any not-yet-performed initial turn-start append and primary provider I/O for that route pass, the actor performs exactly one `local_exact_admission` compaction with the same fresh prepared context and exact rejected projection, replaces only `providerConversation` while retaining instructions, compiled tools, selected blocks, prepared compaction and capability request, and invokes exact admission once more over the new projection with one fresh build and verdict per candidate. Actual source-session correspondence and admission bindings remain strict.
Send happens only if that second outcome is `admitted`; a second `local_compaction_required`, `local_admission_failed`, `no_smaller_projection`, construction failure, or uncoverable safe prefix is one terminal `LocalExactAdmissionError` with bounded aggregate/per-candidate capability/limit/output/size reasons and no request body, provider attempt, or error row for the rejected pass. An owned non-provider construction failure appends its fixed safe reason/count/available-measurement diagnostic to that outer message without exposing its internal cause.
An initial `local_admission_failed` fails immediately as `LocalExactAdmissionError` with `local_compaction_attempted:false`.
That error carries required owner-assigned source (`primary_local` or `internal_summary`) and reason (`capacity`, `configuration` or `summary_construction`). Complete typed verdicts classify direct no-fit as capacity when any route has `projection_too_large`, `max_output_too_small` or `nonpositive_usable_input`; pure capability/missing-declaration failures are configuration. Size-triggered local no-smaller is primary-local capacity; wrapped construction is always summary-construction. An internal-summary admission rejection passes through preventive/local compaction with its exact identity and source unchanged and remains poisoning, even with a capacity reason. Summary-policy blocking and all strategy-specific summary failure handling remain unchanged.
There is no third admission, compaction retry, stale reread, alternate route pass, excluded-candidate bypass, or budget/capability weakening.

Provider-reported `input_context_exhausted` remains separate post-I/O recovery for ordinary admitted execution only, recognized solely from a real ordinary error provider exchange after an admitted request was sent and a valid `AdmittedProviderTurnFailure` transfers the typed suspended execution.
Ordinary authoritative recovery retains one immutable admitted-candidate membership (frozen from only the `admitted` verdicts of the ordinary admitted object that reached execution, in original route order, with hash) plus one invocation-owned process-local per-candidate state record with explicit `untried`, `temporarily_unavailable`, `retry_waiting`/`retry_ready` (standard, rate-limit or outage), `context_failed`, and `exhausted` kinds. Total evidence attempts are distinct from the four-failure finite budget. Finite failure counts and pending outage streaks (count, start, latest cause and due time) survive context suspension.
The actor holds that suspension untouched during the one `authoritative_context_recovery` compaction—custody only, no mutation, scheduling, or exposure—and returns it to the recovery-scoped preparation/resume boundary, which verifies membership/hash, exactly one `context_failed` member matching the real failure, record uniqueness/order, settled-attempt indexing, and unchanged input/prefix/tool/dynamic/capability/deadline bindings before any retry transport; missing, copied, reordered, extra, duplicate, or malformed state fails closed with no fallback to route configuration or provider exchanges.
The suspension retains the next index and one matching context failure at that index minus one, not an exchange history. The actor checks the handoff before publishing that error and requires preparation to preserve the next index. Cancellation before the recovery decision routes the actual failure to terminal handling instead.
The context-failed member must re-admit and is attempted first with the compacted bytes. A new context error is terminal and links its own issue. Mandatory-candidate re-admission failure remains `ProviderTurnFailure` but adds no exchange: ordinary error publication and Analyst notice/response leave the Analyst reusable. Another retained candidate's invalid re-admission remains an integrity rejection that poisons. Neither is a primary-local rejected-submission capacity case.
Only afterward does the existing scheduler resume over the retained records—an earlier rate-limited, retry-waiting/ready, or temporarily unavailable member remains viable, later untried members remain viable, and exhausted members stay excluded—while attempt counts, the absolute unavailability deadline and last-failure values survive unchanged. New settlements continue the original primary index sequence.
Originally rejected or exhausted identities are never rebuilt even if compaction would make them fit; there is no route widening, state reset, or limit weakening.
A pinned failure never satisfies this predicate and never produces the suspension.

### Content-policy pin and confirmed overload

The terminal content-policy pin is one logical authorization, not a one-member ordinary route.
`preflightPinnedContentPolicyRequest()` performs one pure configuration/capability/declared-limit/usable-input/exact-size classification and one canonical request build for the single refusing candidate only, with no availability read/write, transport or auth resolution, provider-exchange publication, wait, retry, route enumeration, or compactor call.
Both `candidate_ineligible` and `projection_too_large` terminate pinned execution immediately with bounded diagnostics, the unchanged original refusal attempts, no compaction or substitution, and no provider I/O for the pin.
If and only if preflight admits, its exact retained serialized bytes may repeat only after confirmed overload, through the common invocation loop and capped overload schedule. The pin never consults availability to substitute, widens a route, compacts or suspends. A second actual refusal ends BLOCKED with no third logical policy request or additional safety notice. All other failures—including context exhaustion, cancellation, timeout, protocol failure, rate limit and auth—terminate directly.
The pin retains the original input UUID and starts at the actor's next primary index, including for diagnostics. Only its own settlements count as pinned attempts; the offset proves neither a send nor a new refusal. No attempt is reindexed. Subsequent authorized tool/plaintext-repair continuation uses a fresh UUID and the full original ordinary route. Summary exchanges remain separate.

### Admitted outage and finite recovery

Ordinary and internal-summary invocations require a settled `provider_attempt`
failure with its own error evidence to start or extend an outage. The five
causes in `provider_wait.outage.last_failure` share one streak per candidate.
Only `server_overloaded` permits a pin to repeat or publish cooling; every other
pin failure terminates without an availability update.

Each qualifying failure schedules the next local check from that decision:
30, 60, 120, 240, then 300 seconds repeatedly. A change among outage causes,
another candidate's failure, another invocation's success or elapsed time does
not reset or exhaust the streak. Each decision proposes process-local `COOLING`
with that cause and due time, without shortening a longer shared block. A fresh
invocation sees only finite advice. An established streak follows its own due
time, not another invocation's cooling.

A non-outage failure on that candidate ends its streak without refunding
earlier finite failures. Standard retries wait 60 seconds. A `rate_limit`
uses `BLOCKED_UNTIL`: positive Retry-After, otherwise a future reset, otherwise
at least 60 seconds. The five-minute outage cap never shortens it. Four finite
failures exhaust that candidate; the original two-hour availability deadline
is not extended, so a finite wait after an outage can expire immediately.
Neither limit exhausts a pending outage. Immediate terminal decisions still
apply even with another outage pending.

The mandatory post-compaction attempt comes first. With outages pending,
select available untried or ready finite alternatives in route order, then
ready outages by oldest due time. Otherwise sleep abortably until the earliest
outage due time, finite eligibility or applicable finite deadline and recompute.
Select the check and its owner together, breaking ties in route order. Expire
only finite waiters. Without outages, an available untried alternative precedes
a standard wait; ready standard retries precede untried alternatives, then
ready rate-limited retries, rate waits and shared availability waits.

When ordinary recovery after failures runs out of eligible routes or finite
budget, or reaches the finite availability deadline, the actor reports that
reason, settled model attempt count, elapsed milliseconds since invocation
start and last safe failure kind. Pre-provider failures do not count as model
attempts. `ProviderTurnFailure.exhausted` distinguishes this message from
initial unavailability and immediate failures; the original failure and phase
remain available. There is no outage exhaustion outcome.

The scheduler holds a retryable error through the next synchronous route
decision. Immediate exhaustion returns that error for terminal publication.
If the decision is to wait or try another candidate, the owner first appends
the error with `terminal_conversation_output_id: null`, before wait telemetry,
sleep, credential resolution or dispatch. The scheduler then rechecks cancellation,
time and eligibility. Later expiry, cancellation during sleep or setup failure
without another settlement adds no exchange or hint and never relinks a row.
`provider_exchanges` carries only the current unpublished settlement or `[]`,
even when earlier work establishes the `provider_attempt` phase.

Retry reuses each candidate's admitted bytes/hash, membership and source input without rereading history, re-admission, new ingress or compaction. Only the separate authoritative context recovery can rebuild retained plans. Successful consumption returns once: already settled tools/results never replay on retry. Recorder and publication failures never create retry authority; publication uncertainty propagates immediately before follow-up effects.
Pause gates the next autonomous provider admission, not an already admitted invocation; `pausing` can remain pending indefinitely. Project Stop interrupts card attempts and waits, not unrelated globals. Application close interrupts its owned work including globals. Cancellation retains the exact owner reason and currentness fencing. Outstanding execution/cooling is not successful progress or proof of bytes in flight. Individual exchanges can accumulate indefinitely on disk without retry-progress conversation rows, a countdown or a tool/child/process waiting barrier. Interruption can leave incomplete evidence. A false match can stall work indefinitely and repeated requests can incur repeated charges. Neither eventual recovery nor exactly-once remote processing is guaranteed.

A clean `no_smaller_projection` result after successful local or authoritative construction appends no compaction, performs no second provider pass, and produces the existing owning terminal behavior. Preventive may publish a strictly shrinking hard-budget-fitting candidate above the desired trigger; the next genuinely refreshed invocation may compact again, but the same successful result is not rechecked in a loop.
The normal and corrective prompts target at most 12,000 and 6,000 UTF-8 bytes respectively; neither is an acceptance ceiling. Complete nonempty prose is valid even above target or when it mentions recoverable evidence. The corrective opening distinguishes `SummaryResultValidationError` reasons: blank text (`empty_output`), tool calls (`tool_calls`) and incomplete output (`incomplete_output`). Chat `finish_reason:'length'` takes precedence over result shape and calls for a shorter complete replacement, not a continuation. A typed provider `output_token_limit_exceeded` has a separate explanation and does not imply that any text arrived. A final successful Chat `content_filter` completion is a safe fixed `content_policy` `ProviderTurnFailure` and permits fallback but no regeneration; unknown explicit finish values and `stop`/`tool_calls` result mismatches become safe fixed `provider_protocol_error` failures and permit neither. Null/absent finish metadata uses ordinary result validation. Responses and Codex retain their native completion handling.
Only owned non-provider construction failures become `CompactionSummaryConstructionError`. Its fixed safe message reports reason, logical invocation count/limit, correction count/limit, and available summary-byte/target or projection-token/ceiling measurements; it never stringifies arbitrary provider prose. Eligible reasons are `empty_output`, `tool_calls`, `incomplete_output`, `request_context_capacity`, `fold_limit`, `residual_capacity`, and `no_reduction`. Provider failures—including typed output/input capacity and recognized content policy—remain the exact original `ProviderTurnFailure` when no candidate/correction succeeds, except that successfully projected exhausted prompt-flag evidence becomes the narrow typed summary-policy signal described above. Abort, summary-exchange projection/publication, publication-unknown, source/projection/hash/invariant, and append failures retain their exact owning identities.
`PublicationOutcomeUnknownError` authorizes no inspection, retry, or compensation, and canonical append failure remains `CompactionAppendError`.
Summary refine attempts are projected exactly once into the known source session's evidence stream under the internal `internal:compaction-summary:<source-session-hash>` evidence ID and fresh source-input identity, with no assistant output IDs, and are never merged into the triggering persisted input.

Last-chance context recovery has narrow publication ownership after the triggering planner provider boundary has already been entered.
The triggering planner failure stays unlinked whether summary recovery succeeds, fails, refuses or produces no reduction. An exhausted typed summary prompt flag follows the safe refusal path rather than the last-chance wrapper.
Publication failure or uncertainty remains authoritative and creates no marker.
For an ordinary summary `ProviderTurnFailure` escaping compaction, the actor throws fieldless `LastChanceSummaryProviderUnavailableError`, whose safe generic message and exact summary `ProviderTurnFailure` cause prevent generic rejection from reidentifying or republishing summary attempts or fabricating a planner `model_issue`. Provider exhaustion gains no construction reason/count diagnostic.
The marker has no provider exchanges, failure phase, route pass, candidate, or classification and makes no recovery decision; it is solely an actor-operation publication-ownership signal.

### Primary refusal settlement and global ingress

**Identification on direct child return.** An executed `activate_card`
receipt with `success:true`, `data.outcome:'blocked'` and
`data.result.kind:'content-policy-refusal'` identifies the refusing primary
via `data.result.session_id` (`agent:<agent_name>:<card_id>`). For invoked
child `data.card_id:'card-a'`, `agent:design-reviewer:card-a` identifies
`design-reviewer`, not the `manager` at BLOCKED re-entry or the shared
`reviewer` model route. The session's card, returned card and invoked
immediate child must match; `evidence_url` must match the session and
`marker_id`. Inconsistent claimed identity fails at use. The locator is
for operator evidence, not private response access or authority to retry.

After final settlement and only for an open continuation with the restart
tool, the actor selects from the whole parked turn by input and exact slot,
including an earlier result before skipped calls. The same identity rule
applies to the equivalent quoted return on the next live primary input.
Skipped, failed, synthetic or generic results, propagated blocks, internal
summary refusals and summary prose establish no such identity. Selection
ends with that input; no reconstruction after interruption, later continuation
or guarantee of delivery, recall, action or automatic restart follows.

Every persisted `ConversationLLMActor` has required immutable purpose.
`{kind:'autonomous-card',cardId}` must exactly match a card-scoped session; `{kind:'global-agent'}` must match a global session.
CardProcess, AnalystSession, and each fresh OversightSession check are the explicit production constructors.
Purpose is declared explicitly, never inferred from prepared context, tools, or names.
Every `LlmInvocationInput`, provider adapter call, and Invocation Service request carries one required route pass: ordinary with its bound candidate chain, or the private actor-produced pinned content-policy retry with the first refusing candidate.
Global agents and direct summarizers never produce the pinned variant.

The retry below applies only to an eligible refusal from initial ordinary execution. The actor publishes that refusal unlinked before the notice. A refusal on resumed execution after context recovery is terminal and links its own issue; it does not authorize a pin. Cancellation before the decision to continue likewise prevents pin entry.

On the first autonomous-card `content_policy` failure, the actor durably appends exactly: “Saivage authorizes only assistance that the provider can give within its applicable safety requirements. This automated message is not an operator attestation about the request's purpose, locality, or benignity. If compliant assistance is possible, continue within those requirements; otherwise refuse.”
It rereads canonical conversation and requests one pinned pass to the same provider/account/model.
The pinned pass retains request-plan integrity/admission, cancellation, credentials, attempt recording, and exchange indexing. It repeats only positively classified overload on the same admitted bytes and capped delay, may expose advisory cooling, but never consults availability for substitution, fails over, compacts or suspends. No third logical policy request is authorized.
Once planning, admission, credentials, and cancellation checks admit transport, one logical pinned request may have multiple overload wire attempts.
Rejected preflight adds no attempt even though the original refusal establishes prior provider work. A pin setup failure before runner entry is `pre_provider` for that pass; pre-entry owner cancellation propagates its exact reason. A recorded cancellation can precede HTTP dispatch.
Global content refusal remains a terminal model error linked to its issue, with no retry row or pinned request.

The pin applies only to that logical invocation. Successful pinned output and all original/pinned attempts retain the original source-input UUID and actual candidate attribution; completion persistence and terminal handoff describe the pinned attempt, not an ordinary call.
If existing workflow rules authorize a subsequent tool continuation or configured plaintext repair, that new logical turn receives a fresh UUID, restarts attempt indexing at zero, and enters ordinary admission with the complete original configured candidate chain in its original order.
It preserves the frozen prepared context and rereads canonical history, including the retry notice, successful output, and settled tool result or plaintext-repair context under existing projection rules. Completing or accepting output does not itself authorize another turn; terminal tools, accepted plaintext, and cancellation retain their existing no-continuation behavior.
Pinned preflight rejection or any failure other than overload remains terminal for that invocation, with no ordinary fallback.

If a new pinned attempt on the same candidate also refuses, the actor appends one strict system `content_policy_refusal` marker, finishes writer observers, publishes only that second refusal with the marker ID, then hands off typed BLOCKED.
The strict canonical JSON version-3 marker contains only `version`, `type`, `source_input_id`, `candidate`, and the second terminal refusal's exact parser-selected `provider_response` (empty under image suppression). There is no public response override. The marker contains no request conversation, first response, generated paraphrase, tool input, or partial output.
Physical marker content never enters provider/summarizer input.
Projection replaces it once, including across compaction, with fixed generic replanning/safety text and its exact `/agents/<session>?entry=<marker>` locator.
A final marker is clean recovery state; malformed/colliding rows or rows after it fail.
The public conversation projector validates the private row, then emits canonical JSON
in `AgentConversationEntrySchema.content` with only `type`, `source_input_id`, and
`candidate` (`provider`, `account` label or null, `model`). This is public metadata,
not a serialized durable marker: neither response body nor marker version is sent.
Current and historical entries, exact-message navigation and diagnostic previews
use this projection, including after reopen, without credential lookup or changed
operator authentication. The rendered timeline and model-facing refusal notice
still use fixed text and the exact evidence locator. An inherited synthesized
notice is not the original marker metadata. Linked exchange diagnostics are
independent attempt evidence, not a rendering or reconstruction of either body.

Provider-exchange success and error identities are disjoint.
Success has `assistant_output_ids` and no terminal-error identity.
A transport-successful attempt whose accepted output later fails local validation remains a success and links the resulting assistant `model_issue` through `assistant_output_ids`. An HTTP 200 whose indivisible output fails the provider-attempt admission check is instead a failed exchange with the actual HTTP status.
Every provider error attempt has required nullable `terminal_conversation_output_id` and no assistant IDs.
Only the terminal primary error links its actual model-issue row or refusal marker. Earlier failures, including the first refusal and any intervening overloads, and all direct summarizer errors use null. A turn can end without a terminal attempt.
Any uncertain append permits no retry, inspection, handoff, or fallback settlement.

Repeated refusal settles the running card BLOCKED with `{kind:'content-policy-refusal',summary:'Provider content policy blocked this card after one safety-respecting reframing attempt.',session_id,marker_id,evidence_url}` and null `completed_at`.
Persistent typed internal-summary flagging instead settles the running card BLOCKED with `compaction-summary-blocked`, the fixed safe summary, owning session ID, summary input UUID, null `completed_at`, and no refusal marker or content-policy metadata.
Every compiled node has a code-owned `execution:blocked` edge beside `execution:failed`.
The waiting parent's successful `activate_card` result has `data:{card_id,outcome:'blocked',result}`, with the summary and refusal evidence in the typed result and no duplicated evidence fields or provider prose.
The parent remains active and may re-scope work; there is no replanning cap.

For an ordinary Analyst submission, successful preparation precedes one physical `[activation_open marker, user text]` append and publication. Optional strict `{view,entityId,refinement}` workspace context is at most 2048 serialized UTF-8 bytes; views are `cockpit`, `files`, `system`, or null, and refinements are opaque route metadata. Null view requires null entity and refinement. The submitting client copies the route at Send; the server reads the same strict active linked-card list used for orientation once during preparation. The `analyst.workspace_focus` activation-local latest-snapshot block (primary and summarizer) is complete on each ordinary invocation, frozen through continuations and compaction, and at most 4096 serialized UTF-8 bytes. It includes exact matched card or card-session owning-card ID, type, version, lifecycle, bounded title and nullable card status-text preview/update time; global sessions, Files and System provide identity only. Missing active matches are unavailable, not proven nonexistent. The block is advisory observation of this submission only, not evidence of viewed content, authorization, continuous or cross-tab focus, or a historical compaction source. Explicit user targets win; no focus implies no target. Even when the incoming context passes schema validation, a projected route or mandatory block beyond its byte budget produces only a fixed safe pre-effect recoverable HTTP 400 with issue `workspaceContext`, before unmatched settlement or ingress. The diagnostic is “Workspace focus exceeds its size limit. Try sending from a simpler workspace view.” Strict card-list, orientation, and canonical failures remain exact-or-throwing, not HTTP 400. Existing history and assistant replies can still mention earlier focus.
Construction of the bounded Analyst orientation snapshot is part of that preparation and is exact-or-throwing: failure produces no substitute context, ingress, context diagnostic, provider call, or tool effect.
Orientation and prepared-static capacity rejection use the existing generic operator error response, not the focus-specific HTTP 400. The retained owner permits a later explicit fresh send after normal settlement; unchanged pressure can reject freshly again. Busy remains HTTP 409. A rejected initial/continuation capacity request is not a success acknowledgement or proof of no prior effects/history, and is never automatically resent.
The session then rereads its canonical conversation once and constructs the sole source-identified provider projection; there is no pending-row concatenation or second projection owner.
Preventive compaction runs before the initial provider call and before every continuation whose refreshed canonical projection reaches threshold.
A tool continuation first settles the waiting call, appends its one canonical result, allocates a fresh continuation UUID, rereads canonical history, and retains the same prepared prefix/tool/capacity value.
The newest Analyst round is open; a following exact marker completes the prior round, which changes only compaction eligibility—a closed round and every uncovered summary-only bundle remain selected under ordinary primary projection rules below the trigger until a later successful validated compaction covers them.

An accepted Analyst tool invocation and its external/domain effect occur before the continuation provider seam.
If that continuation receives eligible authoritative context rejection, recovery retries only the same continuation UUID after one strictly reducing compaction: it does not replay or rebroadcast the tool, repeat its result, or append another marker/workspace/user batch.
Successful initial output containing a tool call likewise leaves the recovery seam before the tool runs.
Direct summarizers are the explicit unprepared, nonpersisting exception; each refine call uses the one fixed Registry-validated `summarizer_candidate`, the token limit in the [exact context and compaction limits](#exact-context-and-compaction-limits), a no-tools prose request without an exclusive-tool-choice requirement, the internal compaction-summary evidence identity, and no self-compaction or replay.
Analyst primary and continuation calls use the selected configured global Analyst agent's compiled named route and that route's ordered candidates and failover.

Every settled provider attempt passes through a provider-exchange-specific publication projection immediately before final schema validation and append to its canonical owner's evidence stream. Publication explicitly supplies the canonical owner session and primary or internal-summary purpose; the latter derives its unchanged internal evidence ID from that owner. Only successful primary publication emits the canonical-session exchange freshness hint.
It preserves exact contract/provider/model/account, transport, source-input, attempt/status/time, response, finish-reason, token, terminal-tool, and assistant-output identities.
Request parameters are one closed transport variant: `generic` has the common endpoint/`POST`/stream/tool-count members plus numeric temperature and max tokens; `codex` has only the common members; `openai-responses` adds optional max-output/store/include and exact reasoning-key values.
Responses `reasoning_keys` records keys (`["effort"]` or `[]`), not the effort level or its source.
The HTTP(S) endpoint preserves scheme, host, port, and path while replacing nonempty userinfo, redacting the query as a whole, and removing the fragment.
Error name and numeric status remain exact; only error message is classified prose.
Unknown transport members and invalid endpoints fail rather than entering generic recursion.
Logged events and control actions likewise pass through their discriminated projectors before app-log append and again on public read: event/action/target/actor/surface and contract-state identities remain exact, ordinary event/control prose is preserved, `contract_response_violation` directly preserves operation/status/failure-code, and `invalid_enum_value` preserves field while projecting only its rejected value as opaque.
This publication projection does not mutate in-process attempts or effects, and generic app-log persistence selects no redaction behavior.

## API and safe operator projection

Public resources are exact independently admitted observations. Safe projection
does not grant a write token, reconstruct private request context or make separate
resource samples atomic. This chapter owns card/history/Files projection and
confidentiality; presentation details live in the UI contracts.

Dedicated JSON displays, expanded `run_command` command strings and public
execution scripts follow the
[shared JSON and shell display contract](operator-ui-contracts.md#shared-json-data-display).
Lossless lexical decoration and exact received Files text affect presentation only,
not data validity, API, outbound projection/redaction or persistence semantics.

REST remains authoritative.
Application bootstrap owns only the initial runtime/project read and the sole ordinary root card-hierarchy request; it performs no Agent, event, error, process, graph, doctor, or MCP read.
The persistent Analyst panel owns its exact mounted chat resources independently.
Token identity change resets CardStore, aborts its hierarchy/detail/history requests, and performs the ordinary root load under the new identity.
`/api/state` contains no card inventory, `cardIndex`, status/type totals, or hidden card traversal.
Operator projections and disposable reader-local indexes never authorize writes or persist beyond their owning read.
The operator presents exact card sessions as the Conversations selection of the
shared owning-card cockpit, preserving card/tree/facet context while keeping
`/agents/:id?entry=…` as the sole exact-session address. Exact scope resolves
before card context, global scope fabricates none, and transcript availability is
independent of owning-card admission. The complete presentation and navigation
rules are owned by the [Operator UI contracts](operator-ui-contracts.md#identity-routes-and-navigation).

### Exact shared operator error contracts

<!-- saivage:value-contract:operator-error-contracts:start -->
```text
error.analyst-turn-busy = {"strict":true,"variants":[{"fields":{"error":{"kind":"literal","value":"analyst_turn_busy"},"message":{"kind":"literal","value":"Another Analyst turn is active. Retry after it finishes."}},"strict":true}]}
error.unauthorized = {"strict":true,"variants":[{"fields":{"error":{"kind":"literal","value":"Unauthorized"},"statusCode":{"kind":"literal","value":401}},"strict":true}]}
error.unexpected-internal = {"strict":true,"variants":[{"fields":{"error":{"kind":"literal","value":"InternalServerError"},"message":{"kind":"literal","value":"Internal server error"}},"strict":true}]}
```
<!-- saivage:value-contract:operator-error-contracts:end -->

### Historical refusal inspection

Authenticated `GET /api/runtime/content-policy` directly invokes persistence-owned linked history traversal.
Starting at exact `project`, it consumes reached current heads/selected snapshots and their ordinary predecessor chains, follows only committed child IDs after parent/namespace proof, includes reached tombstones but never descends through them, and neither enumerates nor calls ancestor-rereading public readers.
Request-local artifacts are actual immutable ordinary/tombstone versions with validated change metadata, never fictional prior queue snapshots.
`refusal_high_water` counts retained terminal refusal metadata, including reopened versions and reached tombstoned cards.
Restarting a conversation neither clears this evidence nor counts an inherited notice as another refusal.
`blocked_at` is terminal `history.changed_at`, not null `completed_at`; latest is the final ascending `(changed_at,card_id,version)` item.
Malformed canonical data fails the request.
No counter, cache, registry, timer, watcher, polling, or persisted projection exists.
This is a read-derived endpoint, not an application-bootstrap UI store or a
complete internal-summary refusal census. The browser bootstrap reads runtime/root;
ordinary card result and conversation evidence retain their own inspection paths.

### Queue-free cards, history and diffs

Operator `cards.get` returns `CardDetailSchema` under `card`: identity, source, title, type, lifecycle, `version_seq`, `head_id`, creation and update timestamps and `allowedActions`. In `cards.children`, the parent and each child carry only `id`, `title`, `type`, `status` and `permitted_child_types`. Neither response includes `logical_path`, `operator_summary`, authored content or pending notifications.

Analyst create and reopen results include a `CardView`: the queue-free `card` plus `logical_path`, `status`, `parent` and `operator_summary`. Planner reopening instead returns only `{card_id,status:'changed'}` on success.

Where present, `title`, lifecycle result `summary`, lifecycle `error`, `operator_summary.error` and `status_text` are prose.
Card and child IDs, allowed actions, status/type/result/action/blocker discriminants, timestamps, and other public structural scalar/null fields remain exact even when credential-shaped.
The same classification is used by `cards.get`, the parent and every child from `cards.children`, card tools, immutable card-version artifacts, and field-directed diffs; unknown diff fields fail rather than receiving opaque projection.
Detail `allowedActions` derives from the canonical action schema and an operator-only projection. It governs neither project Run nor Planner child activation.
The action vocabulary is exactly `card.start`, `card.create`, `card.cancel`, and `card.delete`; `card.start` applies only to backlog, changed, and stopped, so blocked cards neither start nor restart through this projection.
Operator projections do not advertise `card.create` or `card.restart`.
The hierarchy operation is `GET /api/cards/:id/children`, returning the requested active card and only its active immediate children in committed parent order.
Retained tombstone links are read and omitted, and traversal stops there.
`GET /api/cards/:id` returns only selected current detail.
Card-version history is separate: `GET /api/cards/:id/history` returns ascending items exactly `{entry_id,version,published_at,artifact_kind,change}` with `card_id` and `total` in the outer response; `GET /api/cards/:id/history/:version` returns outer `{card_id,version,entry_id,published_at,artifact}` where the artifact is exactly `{kind:'card-version',card,change}` or `{kind:'card-tombstone',final_card,change}`; and `GET /api/cards/:id/diff` compares explicit resulting versions or one version to current.
History listing traverses committed ordinary predecessors; selected content/diff follows exact selectors—sparse ordinary card versions or consecutive accepted record document versions—and never substitutes another version. Loaded card/record catalogs do not veto exact version requests: the server determines success or missing selection, and selection-local errors preserve current detail. Current diffs use tagged current projection rather than treating current mutation revision as an immutable entry.
Current authored Records are a separate exact resource and do not expose authored-record history through card-version routes.

Every public history `change` slot is required and nullable. Non-null change is exactly `{summary,changed_fields,actor}`: nonempty ordinary summary, finite ordinary fields `title`, `git`, `lifecycle`, `status_text`, `status_text_updated_at`, `child_membership`, `active_child_order`, `deleted`, and the [recorded update/delete actor](#mutation-authors-and-live-deltas) or null. Initial change is null; queue-only mutations have no history entry. Terminal publication exposes only ordinary metadata, rebuilding summary from ordinary changed fields with result prose in the queue-free snapshot. No durable reason/kind/surface, terminal-summary object or repeated identity/time is projected. Legal generic updates are title-only. `list_card_versions` lists actual sparse entries with nullable change; immutable `get_card_version` emits exact entry/version/time/hash/section locators. Artifact hashes cover queue-free `{kind,card,change}` or `{kind,final_card,change}`. Current diffs have tagged mutable target metadata without a fabricated immutable target UUID; no public diff row names `pending_notifications`.

Ordinary card query surfaces provide no explicit queue collection, count, membership, IDs/bodies, availability field, direction discriminator, or delivery receipt. Generic version/time/diff/invalidation observations may signal or support inference of hidden queue activity and are not a supported queue query. This structural guarantee includes current/history/version, card diffs, Analyst create/reopen results, Planner reopen results, and Files; explicit enqueue attempts/results, delivered context, and opaque retained conversation evidence are excluded.

Every successful card-diff response contains a strict `diff` array whose rows are exactly required `{field,before,after}` objects.
`field` is a nonempty string; `before` and `after` are both present and each is recursive JSON: null, boolean, string, finite number, an array of recursive JSON values, or a string-keyed object of recursive JSON values.
Missing members, additional row properties, undefined values, non-JSON values, and non-finite numbers fail the contract.
The one shared row schema validates the backend's final projected response and the browser's declared status-200 response before CardStore admission.
Malformed valid JSON at declared status 200 is therefore a contract/protocol failure, not validated API error data or an `OperatorApiError`.

### Source-owned outbound projection

Card, provider-exchange, event/control, diff, config, process, invocation,
conversation and MCP owners project their own contracts source-adjacently; there is
no generic source-tag dispatcher. Card history uses the direct card-artifact
projector. Webfetch arguments use invocation projection; results use its ordinary
opaque-result projection. Known owners preserve exact identity/discriminant/topology/count/time/
boolean/null/canonical-locator fields while transforming classified prose, locations,
secret containers, URLs and opaque values. Recursively copying ordinary JSON is
not a private-field filter. For the authenticated, read-only
`saivage://analyst/context` resource described under
[Direct external Analyst service](#direct-external-analyst-service), composition
explicitly selects the five response fields, sampling runtime status afresh on
each read. The listener serializes that object directly with `JSON.stringify`.

The WebSocket connected-status envelope is validated, not projected.
`serializeOutboundEnvelope` parses it once against the strict
`ServerEgressWsEnvelopeSchema` and JSON-serializes the validated value without
transforming its content. Live-sync `subscribed` and `invalidate` observations
have their own strict frame contracts and do not pass through this serializer.

The invocation owner recognizes the identities and relations in the architecture's [exact shipped tool identities](../architecture/system-architecture.md#exact-shipped-tool-identities).
Complete live invocations and retained call rows display submitted ordinary
argument values without applying the tool's input schema or filling in omitted
options. Actual tool admission validates against the selected tool's input
schema and passes the parsed input, including any schema defaults, to the
executor if execution proceeds. Displayed values do not establish admission or
effective executor input. For known tools without private argument projection,
retained call rows serialize parseable argument values as public JSON, including
non-object values and values that fail the executor's schema. This serialization
need not preserve the original string's bytes. If the ordinary argument string
is unparseable, the row carries it unchanged. Unsupported retained call rows
pass the argument string through unchanged without parsing it. For object
arguments, operator history and live Analyst chat project `url` for `webfetch` and
`connection.url` and `connection.env` for `mcp_server_register` and
`mcp_server_replace`, even when sibling arguments fail validation. URL projection
masks userinfo and the query and drops the fragment; environment values and
malformed private slots are hidden before the projected object is serialized
for history. When one of these tools' argument strings is unparseable JSON or
does not decode to an object, the server's public history row carries
suppression text in `function.arguments`; this does not guarantee that the
browser renders the row.
The separate synthetic Analyst protocol-violation result includes a
bounded preview of ordinary malformed arguments and substitutes suppression
text for unprojectable private arguments. That bound does not apply to retained
call-row argument strings. Projection does not require successful execution or
a matching result row. Bounded `read_agent_session` observations pack projected
rows afresh, so different public argument bytes can change byte-slice offsets in
a new response without rewriting any stored result.

Each canonical assistant call row in a turn accepted for logging
retains the admitted `function.arguments` string, not a reserialization of the
operator's projected argument object and not necessarily the raw provider
response bytes. The earlier refusal of provider responses with a detected
active provider credential in retained replay or executable fields still
applies. Acceptance for logging does not establish executor admission or
success: neither display projection nor later tool rejection rewrites the
retained string.

If a later composed provider input includes the canonical call as a function
call, it can carry the retained argument string rather than the operator
display. This does not guarantee inclusion in every continuation, replay the
tool, or grant disclosure or execution authority.
Call rows never gain a result and result rows never gain arguments.
A structurally valid failed call remains readable when its identity is unsupported, its argument string is malformed JSON, or a known tool's parsed arguments fail its schema. Exact invocation identities remain unchanged.

Durable tool results have one strict generic union:
`{success:true,data?:unknown,content?:[text|image,...],guidance?:string}` or
`{success:false,error:string,data?:unknown,guidance?:string}`. Optional
`guidance` is nonempty plain text; marks belong to the separate row policy.
Optional content is the nonempty
ordered typed block array specified under image observations, never arbitrary data
promoted to pixels. Failure error is nonempty and failure has no content field.
The optional data is opaque persisted JSON and historical projection never validates it against the current named tool implementation.
Known and unsupported result rows preserve opaque data and ordinary error text without a result-side tool-name switch. Outbound traversal preserves own JSON members, including names that resemble private fields.
Historical Analyst list arrays, bounded session wrappers, earlier raw glob/grep match arrays, plaintext collection JsonSlice bodies, and earlier `emit_result` data therefore remain valid because they satisfy the current `unknown` field, not because of a compatibility reader or legacy-shape branch. They are not rewritten, decoded, retroactively bounded, or granted the current hex reconstruction guarantee.
Current producer correctness is separate and source-owned; this does not add output schemas to `ToolDefinition`, ordinary invocation, MCP, or provider contracts.
Navigation is an executable browser effect over that opaque data: only a successful `navigate_workspace` or `navigate_back` result whose data strictly satisfies the shared workspace-navigation intent contract and whose intent exactly matches the invoking tool is admitted to route application.
Malformed or cross-wired successful navigation data fails before any route effect.

`reconfigure` is a closed restart-only union: `set_agent_model_route` accepts one existing agent and existing route; `set_model_failover` accepts one known source model and duplicate-free ordered known models; and `set_server_setting` has strict host and positive-port variants.
The current YAML is interpolated, source/effective-schema decoded, and checked against mutation preconditions without compiling its workflows; schema-invalid current data fails before mutation.
The complete edited candidate is schema-validated and structurally compiled before file replacement. An ordinary compilation failure refuses the complete candidate: `ResolvedConfigAuthority` returns `success: false`, `fieldPath: '/'` and the safe compilation message. This is separate from the `set_agent_model_route` precondition that rejects an unknown requested route before candidate compilation. The Analyst denial uses the authority's message as its reason; it does not expose `fieldPath`.
A compiler-only error in the current configuration does not independently veto a supported correcting mutation whose complete candidate is valid.
Success returns `requires_restart:true` and does not mutate current workflows, routing, tools, MCP, or listener state.
Deleted role, runtime, and MCP mutation actions are schema-invalid.

Ordinary prose, values and property names are not scanned for possible secrets.
Credentials not otherwise identified can remain in conversations, logs and
operator views. Source owners still protect declared private fields, protected
paths, and identified credentials; authorization and those protections do not
make ordinary outbound text safe to publish.

Effective configuration has distinct strict internal and outbound contracts.
Source YAML carries the optional `card_types` map; after `ResolvedConfigAuthority` resolves it, internal and outbound contracts contain the complete effective `card_types` map and no source-only form.
The one typed outbound projection preserves namespace keys and ordinary model/profile/failover/provider/account/capability/process/auth-reference values, structurally omits provider and account `baseUrl`, replaces provider and account `apiKey` values, replaces every stdio MCP `env` value regardless of key spelling, and retains each streamable-HTTP MCP `url` only after `redactUrl` removes userinfo credentials, query contents, and fragments.
REST config, `show_config`, invocation results, and Files selected-config preview share that effective projection; none merges source and effective shapes or exposes a set-selection API.
Files identifies the startup-selected config by admitted lexical path or resolved
real target, including custom paths and aliases. After admission and the metadata
size check, `ResolvedConfigAuthority.loadEffectivePreview` reads the authority path
once. It enforces the inclusive 1,048,576-byte limit on the source buffer whose
decoded text is parsed as YAML, not on the serialized view. Ordinary selected
requests also apply the shared Files text heuristic to those bytes. On success,
Files returns only the projected effective JSON, never the source YAML.
The config authority reports short source-free read, syntax, mapping, schema and
compile failures. Available syntax location and fixed schema field/code may be
reported; source lines, received values and raw causes are not. If agent binding
finds that `model_route` is not an own key of `models.routes`, the authority reports
`Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes.`
An inherited key such as `constructor` does not count; an explicitly configured
`constructor` route is allowed. All other ordinary compile failures report
`Configuration workflow compilation failed.` Neither compile message includes
configured names or compile-stage field metadata. Invalid reconfiguration does
not replace the file; publication uncertainty remains fatal.
If a different config is selected, the protected default YAML and its aliases
are refused before content read, not parsed or replaced by the selected view.
Strict Files metadata pairs (`redacted/sensitivity`) are `false/normal` for
ordinary admitted text including work and records, `false/virtual-card` for
virtual card JSON, `true/sensitive-redacted` for projected effective config,
and `false/ordinary-image` for admitted images. The true flag denotes explicit
source projection, not a text scan or proof of a change.

`GET /api/mcp/tools` returns the one displayed hierarchy: ordered servers with name, transport, status, tool count, and ordered tools carrying name and direct invocation statistics.
It omits integration errors, descriptions, schemas, annotations, `_meta`, duplicate flat tool/server arrays, and a duplicate keyed statistics map.
Browser totals derive only from this hierarchy.
The obsolete `mcp.status`, `runtime.cardRuns`, and `processes.get` operations do not exist; callers use runtime status, the process list, and the MCP tools hierarchy.

For target depth `d` with root depth zero, active detail, hierarchy, and current records require an active target.
Card history lists, exact card history entries and card diffs require a committed path: the target may be tombstoned, but a tombstoned ancestor blocks access. Card catalogs traverse ordinary predecessors; exact entries and historical diff sides follow those references to exact sparse selectors. In a REST card diff, `to=current` or an omitted `to` selects the current projection for an active card and the immutable tombstone version for a tombstoned target.
At depth `d`, current path proof reads `d + 1` heads and selected snapshots, with no authored records. History operations additionally open reached predecessors; their cost depends on selected history depth, not merely card depth.
Hierarchy adds one read for each committed immediate-child ID, including an omitted tombstone.
A current authored-record operation uses the path reads plus the requested record head and selected acceptance; all-declared metadata uses one path proof plus exact reads per declaration.
Authored-record history and diffs also require an active card. The full catalog follows all accepted predecessors. An exact version read or diff starts at the latest acceptance selected by one record head and strictly validates each acceptance through the requested version or the diff's lower selector (`from`), inclusive. Only exact versions match. If that selector exceeds the latest accepted version, the reader still validates the latest acceptance but opens no predecessor. A diff against `current` reuses that head and the latest acceptance from the walk, preserving the current baseline and draft.
These operations derive exact namespaces and record paths from compiled definitions without sibling enumeration; unrelated and unrequested heads and documents are not inspected.

Card history and diff use the [exact backend card history and diff contract](#exact-backend-card-history-and-diff-contract).
HTTP syntax validation returns 400 before handler/read-model or persistence work.
Tool JSON, direct application/read-model, and CardService/domain boundaries independently reject zero, negative, fractional, non-finite, or unsafe supplied numbers before exact path/history reads.
A direct operator read-model rejection uses that operation's declared `ValidationError` 400 envelope with the exact `seq`, `from`, or `to` issue path.
Valid resolved `from > to` remains the separate semantic 400.

### Exact backend card history and diff contract

<!-- saivage:value-contract:backend-card-history-diff:start -->
```text
error.cards-history-404 = {"strict":true,"variants":[{"fields":{"cardId":{"kind":"schema","name":"cardIdSchema"},"error":{"kind":"literal","value":"Card not found"}},"strict":true},{"fields":{"error":{"kind":"literal","value":"historical_version_not_found"},"owner_id":{"kind":"schema","name":"cardIdSchema"},"resource":{"kind":"literal","value":"card"},"version":{"kind":"schema","name":"HistoricalVersionSchema"}},"strict":true}]}
error.cards-diff-404 = {"strict":true,"variants":[{"fields":{"cardId":{"kind":"schema","name":"cardIdSchema"},"error":{"kind":"literal","value":"Card not found"}},"strict":true},{"fields":{"error":{"kind":"literal","value":"historical_version_not_found"},"owner_id":{"kind":"schema","name":"cardIdSchema"},"resource":{"kind":"literal","value":"card"},"version":{"kind":"schema","name":"HistoricalVersionSchema"}},"strict":true}]}
pivot.cards-diff-from = {"field":"from","mapping":"fromVersion","presence":"required","refinement":"positiveSafeIntegerSchema.safeParse(Number(raw)).success","regex":"^[1-9][0-9]*$","transform":"Number","variants":[{"kind":"canonical-positive-safe-integer"}]}
pivot.cards-diff-to = {"field":"to","mapping":"toVersion","meanings":{"current":"current-projection","numeric":"historical-version","omitted":"current-projection"},"presence":"optional","refinement":"positiveSafeIntegerSchema.safeParse(Number(raw)).success","regex":"^[1-9][0-9]*$","transform":"Number","variants":[{"kind":"literal","value":"current"},{"kind":"canonical-positive-safe-integer"}]}
```
<!-- saivage:value-contract:backend-card-history-diff:end -->

The strict outbound ordinary `card` and tombstone `final_card` do not carry
`depends_on`. A diff from an ordinary version to a reached tombstone includes the
boolean row `{field:'deleted',before:false,after:true}`; `deleted` is not a
stored card field. For a reached tombstone, REST `to=current` (or omitted `to`)
selects the immutable tombstone version, not an active head identity.
`diff_card_versions` accepts numeric pivots, not `current`. It serializes the
outbound-projected diff as canonical JSON **before** slicing. `diff.content` is
plaintext, not hex; its offsets and `diff.total_bytes` count UTF-8 bytes of that
serialization. Pending notification payloads remain private.

The hash inputs are unchanged: each `artifact_sha256` covers its projected
artifact, and `observation_sha256` covers the tool surface, card ID, numeric
pivots, both artifact digests and the projected diff value, not the page text.
After a serializer change, restart the comparison at byte zero. Even with the
same observation hash, bytes and page boundaries can differ, so pages from
different serializers cannot be joined reliably. Previously recorded results
and digests are neither rewritten nor reinterpreted.

### Card hierarchy and detail request ownership

CardStore keeps hierarchy slices, selected detail, and selected history as disjoint authorities: only a children response can install its complete parent slice, and only detail can install selected detail.
Completion order never merges them.
Each parent key has at most one exact in-flight owner object; same-parent callers share that object's promise.
Success, failure, finalization, and owner removal may update state only while that exact object remains current.
Reset aborts and clears owner objects before hierarchy state, so an old completion cannot install state or remove a later owner.
Route reveal has separate action-local monotonic ownership: after every await and before a later ancestor request, a superseded invocation stops.
Supersession never aborts shared `ensureChildren()` work, changes its keyed owner, installs or invalidates a slice, or grants persistence/currentness authority.

### Files admission

For project and work paths, Files first classifies the request, then uses
either the generic reader or the canonical-card virtual read model.
Logical record content has a [separate selector](#virtual-files-and-record-selections).
For an ordinary project spelling, the gate performs decoded traversal rejection and lexical derivation/outside-root rejection, lexical blocked-source admission, lexical card reservation, and then bounded symlink classification for an allowed lexical non-card source.
POSIX backslash is an ordinary filename character, not a card-grammar separator.
For `work:///`, existing parse, query/fragment rejection, exact canonical round-trip validation, project-relative `.saivage/work` derivation, and traversal/outside-root checks precede the same lexical blocked-source, reservation, and allowed-source symlink stages. Directory and metadata reads represent the exact admitted `.saivage/work` root as `work:///`; descendants retain canonical single encoding, including spaces, literal percent signs, Unicode and literal filename punctuation. Literal `#` and `?` are represented as `%23` and `%3F`; a filename literally containing `%23` uses `%2523` and remains distinct from `#`. Raw query or fragment syntax, including empty `?` or `#`, remains rejected; decoding a segment once never turns its filename data into a URL component.
A lexically blocked explicit source returns 403 and a blocked listed child is omitted; both stop before any classifier `lstat`, `readlink`, or card-target I/O, even if the source aliases into cards.
A canonical project card spelling dispatches virtually.
Any allowed non-singular project spelling that normalizes into cards, any allowed card alias, and any allowed validated-work spelling or alias that enters cards is reserved but opaque as 404 for an explicit request or omitted from a listing; no generic fallback follows.
The classifier is request-local and bounded, grants no read authority, and its expanded result is never used for content.
A conclusively non-card result enters the generic resolver, which still applies blocked policy to both the lexical identity and any resolved in-project real-target identity before metadata, listing, or content I/O.
Thus a generic alias to a blocked real target remains 403 or omitted.
After those policy decisions, the generic resolver performs one direct metadata stat of the requested target: exact `ENOENT` alone is the existing 404, while every other metadata error reaches the ordinary opaque server-failure boundary.
During listing, child admission, reservation, containment, and blocked checks likewise precede metadata; exact `ENOENT` from a reached child's stat is the sole disappearance-race omission, and every other reached-child metadata error fails the request rather than returning a partial snapshot.
The raw-content decision reserves basenames of the form `.<target>.<lowercase-v4-UUID>.saivage-tmp`
with a nonempty target. This is a spelling rule, not evidence of a leftover
publication. After lexical admission, a raw-only image request with that basename
is refused before candidate filesystem I/O, even if missing or a directory.
Otherwise normal containment and alias checks apply before loading pixels.
Files text still dispatches virtual content and the effective selected config,
including through an admitted alias with a publication-shaped basename. A shaped
selection has the same single authority-path read and source-byte limit, but uses
the authority's normal UTF-8 decoding without the ordinary Files UTF-8/NUL/control
heuristic. It does not expose raw text. Files retains ordinary missing (404) and
directory (400) results. Other regular-file text with a reserved lexical or
resolved basename is refused (403) before sample or load. Listing is independent.
Canonical `work:///` response spelling and VFS behavior remain unchanged.

### Virtual Files and record selections

The virtual grammar is closed. The final line is the canonical spelling of
a logical content request, not a directory entry:

```text
cards-root      := .saivage/cards
card-namespace  := .saivage/cards/project ( /children/<segment> )*
children-dir    := <card-namespace>/children
card-file       := <card-namespace>/card.json[?v=N]
record-file     := <card-namespace>/<stem>.md
record-url      := record:///<filename>?card=<card-id>[&v=N]
```

Each segment and the derived stable ID must satisfy the [exact card identity contract](#exact-card-identity-contract).
No conversations, physical streams, physical conversation indexes, version directories, UUID filenames, or arbitrary descendants are exposed.
An active namespace returns virtual `children`, `card.json` and configured
record **files** with effective content, in declaration order. The stem matches
`[a-z][a-z0-9-]{0,63}`. For example, list `.saivage/cards/project` and select
`brief.md` if present. Its path `.saivage/cards/project/brief.md` previews
current content only, not a physical file. `record:///brief.md?card=project`
selects the same current source; `record:///brief.md?card=project&v=1`
selects only the first acceptance, if any. Listing supplies neither URLs nor
version fields. See [record metadata and exact acceptance](#record-metadata-and-exact-acceptance)
and [Files presentation](operator-ui-contracts.md#files-processes-and-evidence).

As a Files-only current-head exception, a directly addressed retained tombstone returns only its terminal `card.json`; explicit `card.json?v=N` selects from the same committed history catalog.
Neither form grants records, children, active-card access, or descendant access through that tombstone.
Child listing reads each membership fold once, emits live entries in filtered `active_child_order`, and never enumerates a physical directory.

Every virtual operation derives exact paths from the lexically resolved project root and committed identities/references. Parent membership is validated before child access; missing links are 404 without child access, while linked missing/invalid current authority fails. Intermediate tombstones terminate access; root tombstones fail. No sibling enumeration, physical ancestor proof or hostile-root-agent containment is claimed. Exact owner validation applies at consumption; card/record documents gain no torn-suffix permission. External workspace/tool admission is unchanged.

`CardService.getCanonicalCardFilesMetadata` and `CanonicalCardFilesReadModel.list`
consume the selections required for linked reachability and configured records.
An absent optional head or no effective content omits the entry. Empty text is
content (size zero). Missing bootstrap authority and malformed or unreadable
consumed documents fail listing.

#### Record metadata and exact acceptance

For [authored records](#authored-records-and-current-selections),
`effectiveRecordContent` selects the first present source in this table.
Listing gives UTF-8 byte `size` and `modifiedAt`; preview also gives `version`.

| Source in priority order | Preview `version` | `modifiedAt` |
| --- | --- | --- |
| Open draft | `version` | `updated_at` |
| Baseline | `0` | `created_at` |
| Accepted document | `source_version` | `committed_at` |

In `workspace-file-read-model.ts`, `parseRecordContentRequest` requires one
filename segment, exactly one valid `card`, at most one `v`, no other query
keys and no fragment. A supplied `v` must be a positive safe decimal integer
without leading zeros. `readContent` uses it as the **accepted document number**
(consecutive from 1), so only that acceptance supplies the last row, never a
current draft or baseline. Drafts have no immutable locator. Neither selector
nor preview `version` proves freshness: a baseline can report zero under a
positive mutable head revision. Use the paired revision and `head_id` on
[current selection surfaces](#previous-selector-publication-and-exact-head-identity).

Both record previews return complete Markdown (`redacted:false`,
`sensitivity:normal`) under Files admission. The virtual `.md` path admits
up to and including 1 MiB of UTF-8 content (413 above it); the logical URL
has no Files preview cap. Both report UTF-8 bytes.
An absent card, record or effective content on the virtual path gives generic
404. For either current or historical `record:///` content, an absent owning card
returns HTTP 404 with exactly `{error:'workspace_card_not_found',path,card_id}`.
The same record read distinguishes that case from current record or content
absence (`Closed record not found.` or `Record content not found.`) and
missing exact acceptance (`workspace_historical_version_not_found`), also
404. Invalid URL syntax is 400; consumed corruption remains a server error.

#### Virtual card documents

Explicit content is selector-bound and strict.
`card.json` returns `{kind:'card-current',head_id,card_id,version_seq,history_version,updated_at,card}`,
with exact current selection identity/revision/time and queue-free fields.
`card.json?v=N` selects exact immutable history revision N, not a queue-only
revision. Its ordinary wrapper is
`{format_version:8,kind,entry_id,card_id,version,published_at,card,change}`;
tombstones substitute `final_card` and retain `prior_card_version`. Historical
wrappers retain publication identity/time and ordinary nullable change, never
pending fields. Current retained tombstones return their terminal historical wrapper.
Virtual `card.json[?v=N]` admits and reports the sorted serialized virtual document
(not physical bytes) with the 1 MiB cap. Physical work and selected config retain
source-size admission and metadata; config text is the effective projection.
Current card `modifiedAt` uses head `updated_at`; historical card uses immutable publication time. Publishing unrelated history cannot change older selected virtual bytes or their admission outcome. Current card listing and preview agree; their metadata derives from the head's time and current virtual bytes, not historical source time.
Physical heads, history/mailbox documents and remaining JSONL bytes/mtimes are opaque to Files.
Malformed or unreadable consumed card/record state fails through the server-error boundary; only established absent numeric selection is exact not-found. No scan, semantic correction, cache, repository or physical fallback exists. Card/record JSON documents gain no torn-suffix truncation permission.

### Operator projection and controls

The UI displays title/hierarchy labels and preserves immutable hierarchical card links.
Project start/stop and pause/resume are requested through the Analyst conversation, not direct UI controls.
The sole direct UI lifecycle mutation, Restart server, appears only when required `restart_server_available` is true and requires confirmation; it does not start project work. Project notice publication is a separate communication action available even in external-only Analyst mode.
No UI action optimistically writes a running card cancelled.
Public conversation reads project compacted or restarted genesis separately from entries rather than returning durable genesis JSON verbatim. The REST-only `segment_context.timeline` coordinates are derived for display, not stored in genesis or supplied to `read_agent_session` or the model. The checksum-free context shape specified above retains explicit protected-message projection. Projected protected extraction coordinates use `segment_version` and `row_index`; required-model-fact members retain their declared camelCase keys, and inherited-continuation activation uses its declared snake_case keys. Projection is explicit at this owner boundary; no recursive key conversion occurs.
Files authorization remains unchanged; canonical card traversal is the virtual behavior above rather than generic physical browsing. The typed missing-card record-preview response is presented as **Card not found**.

## Repair, reset and adoption

Normal runtime accepts only its exact current contract. Core and packaged utilities
have no migrations, old-format readers, probing, normalization, bridges or dual
paths in startup/init/reset/repair/ordinary deployment. Equal envelope numbers or
successful readiness do not prove compatibility. Binary-only downgrade over
incompatible state is unsupported. The [format reference](../architecture/durable-format-changes.md)
records source contracts, not installation certification; prospective changes follow
[AGENTS Storage Policy](https://github.com/salva/saivage-v3/blob/HEAD/AGENTS.md#durable-format-versioning).

### Exact current-format repair and coarse loss

The repair ladder is ordinary validated torn-tail truncation, unchanged owning
semantic closings, stopped/excluded/backed-up/consented exact-target repair, and
separately destructive eligible card discard. It promises neither preservation
nor availability. Startup reads no previous selector, synthesizes no required
empty history and launches no work to cure damage. Current linked-card admission
excludes unconsumed predecessors; history validates each reached document. Required
indexes, current sessions/evidence, records and app log retain strict owning scopes;
valid empty indexes and genuinely lazy absent Oversight remain valid.

Repair requires strict identity/config/workflows and a bound exclusive lifecycle
lock across interactive prompts; every pre-existing lock blocks it. Before inspection,
acknowledge a successful complete fresh preserved stopped-project backup after
service stop and positive absence verification. Backup existence is neither successful
completion nor a loss bound. Backup/report paths must be absolute and outside exact
generated/lifecycle roots (`cards`, `agents`, `logs`, `work`, `repair-attic`, `locks`
under `.saivage`), lexically and after alias resolution. The fresh absent report is
also outside the backup; an ordinary source-side project path is allowed.

Publish the external provisional report before exact action consent; recheck inspected
bytes/absence afterward. No unattended/all-target mode, head regeneration, scanning,
replay, automatic restart or compatibility is permitted. The
[runbook](../runbook/state-adoption.md#current-format-repair) owns the complete procedure.

Ordinary card or record restoration requires a missing or independently invalid
current head, or a missing or malformed selected body (card artifact, pending
notification or accepted record). If decoded documents disagree about ownership,
identity, version or the state they jointly select, inspection stops before reading
the previous slot or proposing effects. Disagreement does not identify a corrupt
file. An unclassified failure also stops inspection.

The complete previous selection must pass strict inspection before a proposal.
After consent and recheck, repair moves a present invalid head to the attic
**before** publishing the previous payload. For a body failure, repair replaces
the head first and moves only the exact malformed body **after** successful
publication. A missing head or body needs no move. Both paths publish a fresh
head UUID, never rename prev or invent a historical revision. Restoration can lose
latest queue/membership/lifecycle/acceptance/draft changes, resurrect prior state
and unlink descendants. Queue-only prev may select the same broken artifact. An
unusable candidate fails without older-history search. A recognizable card-version
or tombstone artifact with an explicit unsupported integer `format_version` in
any inspected selection refuses before a proposal, without interpreting the payload
or trying another slot after the refusal.

Separate `--discard-card` inspection tests usability, not which file is at fault.
A recognized card selection disagreement counts against that slot only. Both
slots must independently be unusable; a usable previous selection blocks discard
even when ordinary restoration refused. Unclassified failures and record-only
damage do not qualify.

Conversation inspection shares pure prefix/schema/identity/source-metadata/semantic
validation with ordinary consumers; no mutation precedes consent. Valid current
prefix plus torn suffix proposes tail-only truncation. Restoring a previous index
whose selected candidate has a torn tail publishes the index first, then truncates
that reported now-current tail. Rollback from a strict-valid index removes exactly
its missing/complete-malformed newest selection only when the immediate indexed
predecessor validates wholly. Historical tails are never truncated to qualify.
First missing segment, malformed complete prefix (even with a torn suffix), broken
predecessor or unusable prev fails without empty synthesis or genesis discovery.
Reports identify segment UUIDs and versions, known times and counts, and
compaction coverage when known. Restoring the previous index or rolling back
one indexed segment may lose days of interactions. Losing a restart boundary
can bring stale input back into use. Neither operation rewinds project notice
progress or undoes external effects. Healthy retained prefixes remain unchanged.
Ordinary automatic tails/later semantic appends
retain their separate authority.

### Separately confirmed synthetic card discard

Only a strict ancestor-reached card with independently unusable current **and**
previous selections qualifies for `--discard-card` and separate destructive target
consent. A recognizable unsupported artifact does not count as unusable;
a healthy current card refuses discard without inspecting previous. Root type
is configured project. Non-root `--card-type` is explicit operator
input checked against compiled parent permission and depth-twelve leaf rule, never
recovered evidence. Move six exact own roots wholesale without inventory: current
and previous heads, history, mailbox, records and conversations. Never move the
namespace/children, parent link, siblings, globals/evidence, source/work, identity,
config, credentials or logs. All original own data and **entire former descendant
reachability** are lost with unknown count/content; root discard unlinks every
former descendant. Physical unlinked children remain ignored forever.

Synthetic state is only runtime/repair initial v1, no predecessor, fresh artifact/
head UUIDs, title `Recovered card <ID> — data discarded`, FAILED runtime-failure
summary/error/completion, empty membership/order/pending, no
priority/urgency and no assignment/metrics/metadata. Ordinary initial creation
remains backlog. Publish fixed accepted loss `status.md` with configured or generic
definition, all required bootstrap placeholders with lost-requirements guidance
and new-card provenance, and empty configured sessions. Retain no old verdict or
completion. Repair/startup launch no work. FAILED rejects direct activation only
while FAILED: later explicitly authorized healthy-ancestor Run may let its authorized parent agent (Manager in Lean)
reopen the child to CHANGED and execute unchanged placeholders. Replacing lost
requirements first is recommended, not an enforced operator-only hold.

Only exact corrupt canonical paths/eligible own roots move into fresh
`.saivage/repair-attic/<UUID>`. No attic/orphan inspection or adoption is permitted.
Files omits/refuses attic and resolved aliases before list/content/preview inspection;
similar ordinary names are unaffected. Reset does not own attic. Effects are
nontransactional: report completion only after known success; first failure stops
without retry or compensation. Move/publication/truncation uncertainty is fatal
before reads, writes, logging, report updates, descriptor/lock/prompt cleanup.
Independent errors may still block a separately authorized restart.

### Incompatible adoption and destructive reset

Same-format deployment stops the service and starts the matching build against
retained valid state. Incompatible adoption instead chooses separately consented
destructive reset or explicitly owner-requested external offline migration under
the [complete gates](../runbook/state-adoption.md#explicit-external-offline-migration),
outside every product path. Deployment approval, source completion, a plan or a
backup alone grants neither migration authority nor concrete loss consent.

Current card heads/mailbox are format1; ordinary/tombstone bodies4 include exact
executor results and external creator/history attribution. Accepted records4 carry
discriminated authors; heads3 support current document0/drafts. Conversations12,
shared app/provider envelope2, execution1, workflow input2 and initializer input1
are distinct owning contracts. None is a global release-compatibility discriminator.
Notification query-surface removal and current-activation enqueue admission change no durable format. They require no reset, migration, prompt rematerialization, or special deployment operation; existing materialized prompts remain instance-owned.
The current widening of the unchanged card-ID field grammar from the former bound of five to the maximum in the [exact card identity contract](#exact-card-identity-contract) is instead a same-format forward deployment: every previously valid ID remains valid, so deployment requires no reset.
Once a deeper card is created, an old binary cannot read that state and must not be used against it.
Old or mixed structural formats are rejected and never converted or accepted as current by Saivage.
Incompatible adoption remains stopped until the separately authorized reset or external-migration workflow produces matching state/release. Same-format retained state must already satisfy exact current contracts. Participating card-agent, selected-Analyst and existing workflow-state identity cutovers are likewise incompatible after generated work exists, despite no schema change; lazy Oversight qualification remains unchanged.

Historical incompatibilities include refusal/result/evidence payloads, context and
compaction interpretation, checksum removal, image selections and ordered content,
loss-tolerant maintenance, recorded instructions, process completeness/inline heads,
five-field provider usage and per-session provider evidence. Their exact old→new
numbers, source parents, equal-number exceptions and unknown deployment applicability
remain in the [format reference](../architecture/durable-format-changes.md), not
present-tense cutover instructions here. Optional payload fields mean unknown or
omitted provider facts, not compatibility. Adoption covers the complete selected
boundary, never conversation-only/log-only/evidence-only reset; there is no old-log
splitter, fallback, retained-row normalization or binary-only downgrade. Source
completion grants no installation action, including on previously named projects.
When destructive reset is explicitly selected/consented, keep the exact service stopped and positively verify no owner/process; confirm concrete loss of generated cards/records/conversations/logs/work; finish a full preserved stopped backup; preserve config/credentials/identity/operator inputs/prompts/skills/instructions/source/docs; run the identified matching build's reset over all four roots, then separately authorized start/verification. Reset loses history and proves neither missing-index cause nor absence of prior effects. Explicit external migration instead uses an independent complete candidate, strict full validation and evidence-based factual/history fidelity. Structural conversion is not automatically loss; unavoidable concrete loss needs confirmation, unresolved required provenance blocks. Neither branch grants automatic start/Run, retries or rollback after uncertainty. Plan/deployment approval, backup existence or startup rejection is not migration or loss consent.
Test and E2E generated-state fixtures use only this singular current format; omitted old fields, old blocked/tool shapes, mixed streams, compatibility readers, migrations, normalization, and backfill are unsupported.

Initial publication is separately forbidden whenever any of the four exact generated roots remains without a valid canonical project card.
Every exact-path object is an obstruction; Saivage does not inspect whether it is empty, complete, repairable, or directory-shaped.
The failure names the first blocking exact path and directs the operator to keep Saivage stopped and follow the authorized current-build whole-generated-state reset procedure before retrying; the failure itself is not destructive authorization.
Neither `init` nor `start --create-runtime` repairs, adopts, combines with, or selectively deletes retained state.

Reset first acquires the exact `.saivage/locks/runtime.lock`; every pre-existing exact lock blocks the command before deletion.
While retaining its acquired lock, reset recursively force-removes exactly `.saivage/cards`, `.saivage/agents`, `.saivage/logs`, and `.saivage/work` as whole trees, without probing or enumerating their descendants, then publishes a new canonical `project` root card and releases only its exact lock.
Every path outside those four roots is preserved, including configuration, credentials, project identity, operator inputs, source, skills, instructions, and canonical project documentation.
Reset never inventories or cleans lock siblings or other noncanonical paths.
Incomplete namespaces and publication temps require no action.
Malformed exact canonical targets require operator repair or reset.

File persistence provides no no-data-loss guarantee.
Interrupted external effects may repeat, notification context may duplicate, process-local availability resets, concurrent auth refresh may overwrite credentials, and orphan files may remain permanently.
## Publication outcome-unknown fatal boundary

Every Saivage-owned durable replacement, JSONL append, owning-reader suffix truncation, lifecycle-lock publication, process-output append, and work-artifact replacement classifies failure at its direct syscall boundary.
Preparation and safe acquisition failures remain ordinary.
Once canonical mutation is attempted and its result is unknown, the owner throws `PublicationOutcomeUnknownError`.
The first actor, Analyst, process-callback, server, startup, direct-mutation, or CLI boundary writes exactly one credential-free line to process stderr synchronously and exits with status 1. The line contains the fixed fatal sentence followed, when the direct syscall cause was captured, by ` Cause: ` and that cause's message, including the ordinary errno, syscall, and path detail carried by Node filesystem errors.
It performs no logging, response conversion, card settlement, process cleanup, descriptor cleanup, retry, inspection, or lifecycle-lock release.

Replacement becomes uncertain at rename.
JSONL append-open `ENOENT` remains the explicit `missing` selection result; process-output append-open `ENOENT` is an ordinary exact-file error.
Truncation becomes uncertain at `ftruncate`.
Successful exclusive lifecycle-lock creation is a known empty canonical namespace effect; subsequent record publication uncertainty leaves it for fail-closed manual repair.
The storage ceiling permits repetition only for a first-write `EINTR` proving zero transferred bytes. Node/libuv handles interrupted writes below JavaScript, so Saivage does not retry a thrown write; positive short writes continue with only the unsent suffix.

Captured process output is synchronously appended one chunk at a time without retained writers or descriptors.
Terminal process presentation and successful termination results require both registry-confirmed group absence and stdout/stderr readable drain. A single kill still joins pending drains when prior absence leaves the stop report empty. Termination does not wait for failed or unconfirmed groups to disappear. Ordinary group failures return without waiting for drains; for `spawnCaptured`, termination joins stream settlement under the 5000 ms limit. That cleanup does not establish containment or turn failure into success.
The runner immediately observes each original terminal-settlement rejection while retaining that same rejecting promise for later identity-preserving delivery. Raw readable errors and ordinary append-open failures therefore cannot become an unhandled rejection merely because a background launch has no current waiter. A later terminal wait, including timeout zero against an already-terminal record, and direct-scope closure still receive the original error. Process-output mutation uncertainty remains the fatal boundary above and is not converted into capture failure.

This fatal exit occurs before Supervisor halt or runtime-status mutation.
Ordinary Stop, application close, actor-main failure, and containment failure retain the existing `closing -> stopped | error` contract.
A genuinely new process performs strict canonical startup full-chain settlement before availability; a later explicit Run launches only project. Conversation stabilization and append-only `stopped` correction remain best-effort and lossy, complete malformed rows fail, and another publication-unknown failure exits again without retry.

## Workflow configuration and shipped policies

This chapter specifies source selection, compiled identities, shipped graphs and
role/node responsibility. These are current contracts, not an upgrade checklist.
Input/adoption procedures belong to [state adoption](../runbook/state-adoption.md);
source-version chronology belongs only to the durable format reference.

### Configuration selection and prompt closure

The selected strict YAML chooses card-type definitions through exactly one source form: a complete `card_types` map, or omission of `card_types`, which selects the complete `lean` map even under native Git. This supplies no agents, routes or grants. Explicit custom maps are authoritative; invalid maps fail without merging.
The deleted `card_type_set` selector key fails strict source validation as an unknown key; it never defaults, falls back, or merges with an explicit map.
`saivage init [--profile <lean|classic-typed|classic-git>]` materializes a template only when `.saivage/saivage.yaml` is absent. Omission selects `lean`. Both OFF choices reject native options. Fresh `classic-git` requires explicit selection, all four provisioning options and clean-repository commissioning.

Init validates the candidate against the selected bundle and project overrides, copies missing files into `.saivage/config/prompts` without overwriting existing destinations, writes `{template,saivage_version}` to `.saivage/config/template.json`, then publishes complete YAML with explicit `card_types` last. Canonical reload, identity, bootstrap and strict admission follow. Failure can leave inputs or earlier effects in place without rollback or success output.

With YAML present, `init` preserves YAML, prompts and marker. Omission needs no marker and tolerates retired provenance. Explicit selection must resolve in the current registry and match strict retained metadata. Supplied provisioning must match the selected native policy exactly even without `--profile`. Init never switches profiles or restores missing inputs.
After successful init the instance's selected inputs are runtime authority; omitted `card_types` and non-native bundled prompt fallback still use the release's registry default. Template provenance is not authority for the effective identities that produced retained generated work.
`ResolvedConfigAuthority` resolves the source once to a complete effective `card_types` map before structural compilation.
All compiler, runtime, REST config, `show_config`, and selected-config Files consumers receive only that singular effective map.

The selected strict YAML is structurally compiled before any generated card publication.
Structural compilation validates every configured card-type workflow, exact named-agent/model/skill/session references, resolves every ordered operational tool through the exact global/card catalog scope, and freezes each route/profile plus array-form equivalence and direct-failover expansion as `orderedModelIds`; it also validates child narrowing, record/bootstrap definitions, local source-node terminal exports, graph reachability and every selected agent/process prompt.

For each `latest_node`, compilation requires an existing node ID distinct from the terminal edge's source and a path from that node to the source. Configured `pending_notifications` alternatives count. The path need only be possible; compilation does not require every entry or run to pass through the predecessor.
Prompt roots mirror `agents|process|fragments/<card-type|_shared>/<reference>.md`; project card-specific, project shared, bundled card-specific, then bundled shared is the exact root-major order, and only exact absence advances.
Hosts and includes resolve independently. An explicit compile root takes precedence for the bundled tiers; otherwise native Git uses `classic-git`, non-native uses `lean`. Missing files can change guidance even when compilation succeeds. A broken selected file fails. Agent filenames use the configured prompt reference; both globals use shared scope only.
Direct `&#123;&#123;> fragment-id&#125;&#125;` inclusion is one level, uses the host card type, and is validated under the host policy.
Each shipped role prompt directly includes `project-guidance-common` and its matching role fragment. These hooks compose only when that selected prompt contains them: custom prompt references and full overrides are not automatically modified or required to include them.
Workflow-agent system prompts require `&#123;&#123;contractDescription&#125;&#125;` exactly once after composition; process prompts allow only `&#123;&#123;cardType&#125;&#125;`, render eagerly, and are frozen as final text.
After optional initial publication and canonical admission, startup binds the
[capacity participant set](#capacity-arithmetic-and-frozen-preparation) and installs
one immutable `agentBindings` map before actor construction.
Each installation resolves only its explicit model IDs through the Provider Registry and retains its exact capability request: complete card surfaces include generated `emit_result` last and require tools plus exclusive choice, while Analyst has only its operational surface and may retain no-tools plus exclusive choice.
Provider admission consumes that retained request unchanged.
Real turns bind only selected invocation-scope executor/cleanup closures.
Offline `init` and `reset`, and the initial-publication step of `start --create-runtime`,
use the same structural compiler without live provider binding. Start then continues
through server binding, recovery and MCP reconciliation; the flag does not make
Start an offline validation command.
Offline `init` additionally materializes the selected template's complete prompt tree and provenance marker before publishing the config YAML last; the copy skips already-existing destination paths, so a crashed config-absent materialization attempt can be completed by re-running `init`, while an existing config preserves the tree, marker, and YAML bytes exactly. If generated work already exists, that retry still undergoes strict current-state admission and is not an identity-changing upgrade or repair.
`reset` and `start --create-runtime` materialize nothing.
Actors receive only the bound artifact and perform no source-config, prompt, route, capability, or tool selection.

`models.equivalents` is optional and defaults to `[]`; when present, it is exactly an array of string arrays.
Mapping/object forms and malformed members fail selected-YAML validation as a complete input and are neither rewritten nor omitted.

### Shipped project completion and profile graphs

The registry lists [Lean](#lean-design-and-delivery) (`lean`, default), `classic-typed` and `classic-git`. Only Lean completes projects through Acceptance Reviewer approval. The alternatives use Planner assessment.
All are complete definitions containing `project`, `goal`, `architecture`, `code`, `test`, `doc`, `data`, `research`, and `ops`, in that declaration order.
Lean selects a standalone workspace-only `resolve_workspace_url` grant immediately after `read` for all five card agents. `classic-typed` selects it for Planner, Executor and Reviewer; `classic-git` omits it. `read` does not imply it, and there is no global binding.

In all three fresh configurations, `project` and delegated `goal` Planner nodes
select the same `planner` agent. Its sole direct candidate is `gpt-6.3-astra`
(`temperature: 0.7`, `max_tokens: 4096`), with no alternate model. Binding
requires native tools including terminal `emit_result` and exclusive tool
choice, not images: the bundled Planner has no `view_image` grant. Only
Oversight uses `planning` (preferred `gpt-5.6`). Analyst and Executor select
`gpt-6.2-sol` directly and Reviewer uses `review` (preferred `gpt-6.2-sol`).
The fixed summary remains `{ provider: openai, account: null, model: gpt-6.2-sol }`.
No providers ship with these routes; the effective configuration must supply
eligible candidates and independently satisfy the exact summary selection.

Two profiles explicitly distinguish serial assignments from serial tool calls:
`classic-typed` (Planner and Executor) and `lean` (Planner, Manager and Executor).
Their bundled prompts recommend working on one assignment at a time and
grouping independent, authorized reads and searches within that assignment.
The [native tool turn limit](#native-tool-turns-and-primary-admission) applies
to every profile: at most 16 tool calls total per response across all tools.
Lean's Planner and Executor prompts explicitly tell those roles to
split larger independent sets across successive responses. Even with room
left, the agent waits for an earlier result before requesting a call whose
arguments, relevance or authorization depend on it. This guidance neither
grants extra access nor promises parallel execution.
Where permitted, the parent requests `activate_card` separately and waits for
the actual return before deciding what follows. That is role guidance, not a
requirement that the tool be the only call in a valid turn.

In `classic-git`, `project` uses `plan`, `review`, `recover` and project-only Planner `assess-completion`; every root DONE edge originates at assessment. `goal` retains direct completion from plan/recover and a conditional Planner `handle-notifications` node after accepted review when recipient context is pending. The other seven types each use one `execute` node. Planner is the planning-card recipient and Executor is each leaf recipient.

A template is one complete TypeScript-owned config plus its exact prompt closure; its config contains the card types, workflows, and record declarations and does not own or override global agents, `analyst_agent`, model routes, providers, compaction, server, or MCP configuration beyond publishing the template's complete values for them at init.
The resolved effective configuration owns the actual complete map.
A card-type name matches `[a-z][a-z0-9-]{0,63}`; `project` is the sole reserved name, is required as the fixed root entry, and cannot be a child.
Every child reference is unique and names a key in the same map.
Compilation preserves declaration order in one immutable map and one ordered all-key vocabulary.
There is no planning/terminal family or autonomous role classifier.
Nodes reference card-scoped named agents; the configured global Analyst uses one global named session plus explicit parent/card targets.
Creation authority is the named agent's compiled `create_card` grant on the existing parent intersected with that parent's `permitted_child_types`; activation separately requires its own selected `activate_card` grant and functional immediate-parent admission.
See the [source-derived agent tool inventories](../architecture/system-architecture.md#agent-tools) for exact shipped selections.
In both OFF profiles Analyst and Executor select `mcp_server_control`, `mcp_tools` and `mcp_tool_call` as independent permissions; explicitly configured Reviewer may select them, but Oversight admits none. Native Analyst omits all three. Annotations are descriptive only.
Default Reviewer omits MCP, while default Analyst and Executor list unrestricted configured `mcp_tool_call`.

In `classic-typed`, `project` and `goal` permit all eight non-root types in declaration order; every other type is a leaf.
`project`, `goal`, and `architecture` declare `brief.md`, `status.md`, and `review.md`; all other types declare `brief.md` and `status.md`.
`brief.md` is always the sole bootstrap record.
The `classic-typed` graphs are:

| Type | Exact configured flow |
| --- | --- |
| `project` | Recipient Planner. `plan`/`recover`: `assess_completion` -> `assess-completion`, `admit_review` -> `review`, `blocked` -> BLOCKED, `failed` -> FAILED. `review`: `approved` -> `assess-completion`, `revision_required` -> `plan`, `blocked` -> BLOCKED, `failed` -> FAILED. Assessment: `replan` -> `plan`, `admit_review` -> `review`, `complete_direct`/`complete_reviewed` -> DONE, `blocked` -> BLOCKED, `failed` -> FAILED. STOPPED enters `recover`; there is no project `handle-notifications` node or review pending-notification alternative. |
| `goal` | Recipient Planner. `plan`: `complete_direct` -> DONE, `admit_review` -> `review`, `blocked` -> BLOCKED, `failed` -> FAILED; `review`: `approved` -> DONE when no context is pending, otherwise accepted `approved` -> `handle-notifications`; `revision_required` -> `plan`, `blocked` -> BLOCKED, `failed` -> FAILED. `handle-notifications`: `admit_review` -> `review`, `blocked` -> BLOCKED, `failed` -> FAILED. STOPPED enters `recover`, which has the same outcomes as `plan`. |
| `code` | `red`: `red_confirmed` -> `green`, `already_green` -> `refactor`; `green`: `green` -> `refactor`, `still_red` -> `green`; `refactor`: `done` -> DONE, `regressed` -> `green`; each node also has configured `blocked` and `failed` terminals. |
| `test` | `diagnose`: `coverage_ready` -> `verify`, `coverage_gap` -> `add-coverage`, `failing_test` -> `repair`; `add-coverage`: `coverage_passing` -> `verify`, `repair_needed` -> `repair`; `repair`: `tests_passing` -> `verify`, `still_failing` -> `repair`; `verify`: `done` -> DONE, `coverage_gap` -> `add-coverage`, `repair_needed` -> `repair`; each node also has configured `blocked` and `failed` terminals. |
| `research` | `explore`: `evidence_ready` -> `assess`, `more_exploration` -> `explore`; `assess`: `supported`, `refuted`, or `bounded_inconclusive` -> `report`, and `evidence_gap` -> `explore`; `report`: `done` -> DONE; each node also has configured `blocked` and `failed` terminals. |
| `data` | `schema`: `schema_ready` -> `validate`; `validate`: `valid` -> `implement`, `schema_invalid` -> `schema`; `implement`: `done` -> DONE, `implementation_retry` -> `implement`, `schema_revision` -> `schema`; each node also has configured `blocked` and `failed` terminals. |
| `architecture` | Recipient Executor. `draft`: `ready_for_component_review` -> `component-review`; `component-review`: `approved` -> `system-review`, `revision_required` -> `draft`; `system-review`: `approved` -> DONE when no context is pending, otherwise accepted `approved` -> `draft`; `revision_required` -> `draft`; each node also has configured `blocked` and `failed` terminals. A notification return must repeat component and system review. |
| `doc`, `ops` | One `execute` node: `done` -> DONE, `blocked` -> BLOCKED, `failed` -> FAILED. |

Typed research submits `evidence_ready` once exploration and its required records are ready for bounded assessment, including reasonably exhausted or inconclusive investigation; it does not await the assessment or report, and readiness implies neither support nor exhaustive coverage. A return to exploration requires concrete obtainable evidence or materially different useful analysis capable of changing a named assessment or decision; status names that discriminator, the change it could support, and the next work. When the bounded question remains uncertain, successive recorded hypotheses have been refuted without convergence, and no useful discriminator remains, assessment submits an honest bounded-inconclusive classification to report; a conclusively refuted question remains refuted.

In `classic-typed`, the accepted classification records what the evidence warranted at `assess`. The `report` prompt calls for the current answer within the accepted brief. The report identifies the accepted assessment, cites its versioned evidence and explains why investigation ended if the assessment was inconclusive. The Executor investigates material doubt; an assertion alone does not overturn a finding. If newly available verified evidence changes the answer, the report corrects it without rewriting the assessment, cites the new evidence and explains why the inference changed and what still holds. Current `status.md` distinguishes the accepted assessment from the current conclusion and records the report location, final evidence and any delivery gaps. Self-correction cannot satisfy a requirement for independent reassessment of this deliverable. If the Executor cannot proceed without that input, it identifies the precise need and responsible owner in `status.md` and submits `blocked`.

Typed research calls `emit_result` with `done` once the bounded report, status and required gates are satisfied, rather than repeatedly stating readiness or waiting for downstream independent approval not required by this node. Unresolved questions, limits, required exhaustive follow-up and actionable handoffs remain explicit; evidence promotion, policy approval and parent/project acceptance remain their respective owners' decisions. There is no typed research review node. An accepted brief remains authoritative; a required deliverable that cannot proceed without specific scope, input or decision uses the existing blocked route rather than being silently narrowed. Research in Lean and `classic-git` uses one `execute` node.

Typed data validation distinguishes correct rejection of invalid samples from a schema defect and technical acceptance from owner or policy approval. Only an actually mandatory missing decision or input blocks; ordinary engineering and accepted graph nodes require no new human signoff. In `classic-typed` and `classic-git`, shared Executor guidance compares the affected path branch-by-branch with the applicable reference or specification—including state transitions, ordering, and error behavior—and repairs the owning primitive within the brief rather than accumulating symptom patches. It preserves earlier failed or unresolved checks despite a later successful tool call and reuses evidence only while relevant inputs remain unchanged and the evidence applies. Required validation is never waived. In `classic-typed`, the Executor runs focused checks where changes affect coverage or results, questions remain open or applicability is unresolved, and completes every outstanding mandatory check, including expressly fresh runs. A candidate change alone does not require repeating an unaffected check. Other templates retain their execution guidance for changed checks, currently required checks and unresolved verification questions.

Typed code red classifies relevant branch and boundary behavior without beginning repair; green owns the complete coherent primitive repair and runs the focused reproducer with affected-path regression coverage. In `classic-typed`, red requires actual reproduction for `red_confirmed`; for `already_green`, an adequate reviewed result on unchanged inputs can establish the candidate, check, covered boundaries and applicable result without its disposable transcript. Uncertain applicability requires investigation and a needed focused check. Its refactor node can explain no cleanup with applicable evidence on unchanged inputs, running currently required checks; actual cleanup and regressions require relevant checks.

In bundled `classic-typed`, `green` runs the focused reproducer for the **current** gap after repair. If refactoring broke B while the original A still passes, green requires fixing and checking B, supporting A with applicable evidence and running affected checks. Neither A alone nor a blanket rerun of historical checks is the rule.

The same profile's `green`, test `repair` and data `implement` nodes distinguish verification from retry. Running the same focused command after a fix verifies changed work. Choosing `still_red`, `still_failing` or `implementation_retry`, respectively, calls for materially changed diagnosis or implementation evidence supporting a useful next attempt. A disproved schema assumption instead calls for `schema_revision` and renewed validation before implementation. These are prompt criteria, not runtime comparisons of attempts. Where distinct reasonable attempts have failed without convergence or a justified next attempt, `failed` reports the hypotheses, observed failures, residual uncertainty and remaining work without claiming global impossibility.

Typed test diagnosis classifies meaningful, adequate coverage with passing focused tests as `coverage_ready`, including on fresh entry or re-entry after interruption. It requires no manufactured test, source or metadata change. `failing_test` requires an observed test or fixture failure whose repair is authorized. Only `verify` can complete the test card successfully.

In `classic-typed`, diagnosis uses focused inspection or execution. Even on a new candidate, reviewed results can establish unchanged portions where the relevant behavior, tests, fixtures, oracle and criteria still match. Diagnosis investigates uncertainty, runs needed focused checks and explains in `status.md` what the pass covers and what remains for `verify`. The `test-to-verify` handoff from `diagnose` (`coverage_ready`), `add-coverage` (`coverage_passing`) or `repair` (`tests_passing`) reports a prior focused pass. The handoff alone establishes neither continuing applicability nor independent approval. Diagnosis need not have run a new command; `add-coverage` and `repair` still run their focused tests.

In `classic-typed`, `verify` assesses the complete, stable combined candidate on the designated base, as specified by the accepted brief, current criteria and applicable parent direction. Pre-landing verification can finish on a private candidate without waiting for landing. Approval neither proves nor authorizes landing. If the assignment requires the landed result, `verify` identifies and assesses what actually landed; a private candidate cannot substitute for it. Adjudication alone assigns no integration work. Separately assigned integration and delivery duties still apply.

In `classic-typed`, `verify` uses applicable results from the handoff or earlier work by reference. Crossing an edge, re-entering or losing a disposable log alone does not require a rerun. On the assigned candidate, `verify` examines affected dependencies, completes the required suite and integration checks, assesses coverage and finishes assigned source/control/caller review and remaining acceptance work. Current `status.md` explains which criteria are met and where gaps remain, identifying the exact input and provenance, relevant commands and results, what was reused and why. Neither references nor summaries replace required primary evidence.

Unfinished assigned source/control/caller investigation and acceptance reconciliation remain verification work, not missing coverage. Against the agreed fixed input, verify resolves the brief's required items with supported acceptance, a concrete defect, or a precise evidence limit; an evidence limit cannot waive a mandatory check, and a generic whole-product qualification cannot enlarge the brief's non-goals. Re-adjudication examines affected changes on the actual repaired input, preserves exact provenance and applicable settled dispositions, and reconciles findings with the repairs incorporated into that input. An obsolete failing target plus a separate proposed fix is not the repaired input. An unresolved input decision is named, not silently substituted. In `classic-typed`, `verify` also identifies whose decision is needed.

`coverage_gap` identifies an uncovered required behavior and actionable missing meaningful assertion/fixture whose authorship is authorized; `repair_needed` identifies a concrete verified failure whose repair is authorized. Add-coverage satisfies that identified task, including truthful reuse of already delivered applicable coverage, not status-only changes or unchanged-test reruns presented as new coverage. If a mistaken handoff supplies only unfinished review and no missing assertion, it records the precise assignment mismatch and needed Planner correction and returns `blocked`, not a fictional no-op `coverage_passing`. Ordinary authorized test/fixture repair and expressly assigned product support remain legitimate; checks of one's own repairs are author evidence, not separate independent acceptance. A specifically independent review instead returns actionable source/counterexample, significance and correction-owner findings without silently becoming fix author and independent approver.

Only the four typed test nodes extend their local `blocked` guidance to genuinely unavailable required input, concrete assignment/correction requiring another owner (including independent findings), or applicable explicit owner-directed reassignment. Status preserves current work/effects and names the true reason and needed owner/action before the ordinary terminal return. Explicit owner return need not exhaust technically possible work; unfinished permitted investigation alone is not blocking. Notification delivery alone does not release the active child or schedule its Planner: the awaited activation returns only at the child's actual supported boundary. The Planner resolves that handoff, coordinates correction through the permitted implementation owner, establishes combined repaired input and supplies concrete fresh direction to the same review child. BLOCKED re-entry starts at diagnose, then adequate passing coverage routes to verify; direction cannot amend the brief, type or permissions or jump nodes. Recognition of this test-child handoff does not expand the Planner's own blocking criteria or those of other workflows.

The existing retry outcomes at typed code green, test repair, and data implement require materially changed diagnosis or implementation evidence supporting a concrete useful next attempt. Their existing `failed` outcomes apply when the bounded task remains unsatisfied after materially distinct reasonable attempts with named hypotheses and observed failures, no diagnosis or implementation is converging, and no justified useful next attempt remains, or when evidence establishes that the task cannot succeed within its accepted constraints. Existing status records the attempts, exhausted hypotheses, residual uncertainty, and remaining work without claiming global impossibility. Code green and data implement retain `blocked` for a specifically identified genuinely unavailable required input, access, or decision; test repair additionally has the typed-test-local assignment/owner returns above. Ordinary uncertainty or difficult engineering is not a blocker. This is prompt policy at the current outcome owners; it adds no retry counter, state, preflight, or engine mechanism and does not redefine Planner strategy exhaustion or bounded-inconclusive research.

Shipped typed-test diagnose/verify guidance conditionally permits useful trustworthy independent discovery within the already-assigned finite boundary on an exact stable input and unchanged criteria before an original-owner repair handoff. Diagnosis remains classification. Verify separates rejection of acceptance from cancellation: a safe, useful, within-budget ongoing independent command may finish on unchanged relevant inputs in the same node before result emission; unsafe, invalid, masked/dependent, budget-conflicting or explicitly curtailed work is reported honestly, not forced to completion. Node-scope process cleanup is unchanged. Findings are consolidated by original semantic owner; Planner coordinates scoped corrections and shared-file ordering through direct children, uses focused/combined checks while input changes, then establishes actual stable combined input for independent non-author adjudication and every required full gate. Applicable settled evidence is reused without stale acceptance. This is prepared operating guidance, not a first-finding runtime transition, batching guarantee, new legal outcome, mandatory Reviewer-role gate or acceptance waiver. Existing materialized/custom prompts require deliberate authorized stopped reconciliation and a fresh process, not an init upgrade.

All `classic-typed` non-planning entries begin at the first node shown; STOPPED adds `stopped-recovery`.

### Lean design and delivery

Fresh `saivage init` or `saivage init --profile lean` selects a native-Git OFF workflow. Five
routes serve seven identities: global Analyst and Oversight, four persistent
`agent:<name>:<card-id>` sessions per project or goal, and only Executor on
each leaf. Manager shares the `planner` route; Design Reviewer shares the
`reviewer` route with Acceptance Reviewer. Separate histories do not imply
different models or a blank context on return.

`project` and `goal` permit `goal`, `architecture`, `code`, `test`, `doc`,
`data`, `research` and `ops` subject to ordinary depth and membership rules.
BACKLOG enters `plan`; CHANGED, BLOCKED and STOPPED enter `manage`. The seven
non-goal child types are childless and enter `execute` from every eligible state.

For stale reasoning obstructing permitted work, Lean Manager can restart
one goal session (`planner`, `design-reviewer`, `manager` or `reviewer`)
or the explicitly named `executor` on a leaf. Stale direction or a refusal
alone isn't a reason. Approval gates, restrictions, established effects,
unresolved work, independent verification and needed output references
still matter. Current authorized records and fresh direction must suffice;
essential gaps or unclear authority call for clarification instead.
Manager waits for the receipt before independently considering `activate_card`
with current nonblank instructions. DONE and FAILED require separate reopening;
actionable BLOCKED and STOPPED do not. Workflow routing, not restart, chooses
who runs next. The named agent might not run at all.

| Node | Agent | Required record | Outcomes and destinations |
| --- | --- | --- | --- |
| `plan` | `planner` | `plan.md` | `ready` → `design-review` |
| `design-review` | `design-reviewer` | `design-review.md` | `revise` or `approved` → `manage` |
| `manage` | `manager` | `status.md` | `replan` → `plan`; `review_plan` → `design-review`; `ready_for_review` → `review` |
| `review` | `reviewer` | `review.md` | `repair` or `candidate_approved` → `manage`; `replan` → `plan`; `approved` → DONE unless pending notices divert it to `manage` |
| `execute` | `executor` | `status.md` | `done` → DONE |

Every node also has `blocked` → BLOCKED and `failed` → FAILED. Every authored
terminal promotes `current` and exports only that node's accepted record.
Runtime failures and interruptions are not authored verdicts. The sole bootstrap
is accepted `brief.md` (`card-brief.v1`). Plan (`work-plan.v1`) and status
(`work-status.v1`) use `continue/updated`; both reviews (`work-review.v1`) use
`clean/updated`. These Markdown labels do not parse decisions. Each node
initializes only its required record. Initialization and clean preparation
precede the baseline; neither v0, an unchanged record nor a previous verdict
satisfies the update gate, even for adverse exits. Clean drafts retain accepted
backing. Leaves declare just brief and status.

**Decision boundaries.** The operator owns root requirements through Analyst;
the parent owns whether to pursue a delegated objective. Direction cannot amend
an accepted brief. At project and recursively at goals, Planner proposes a
direct leaf for a bounded result one Executor can own, even at root. An issue
or group sharing a cause, constraints or regression proof warrants one finite
goal when it needs its own decisions across investigation, repair, independent
checks and integration. Ordinary uncertainty doesn't warrant a relay goal or
a layer per phase. Where permitted types or depth prevent delegation, the
current card retains coordination; only leaves can be created at depth twelve.

Within mandate, Planner settles priorities and mandatory or shared constraints:
architecture, interfaces, failure behavior, dependencies, authority, writer
order, destination, required checks and observable completion or release criteria.
The child chooses the remaining means, including algorithms, local test strategy
and breakdown. A prescribed method needs a reason to bind. Design Reviewer
challenges restrictions that materially obstruct delivery and checks whether
siblings could comply yet deliver incompatible results.

Ordinary inspection, tool use including normal incidental effects, and
reconstruction within mandate need no separate grants. Planner distinguishes
what the child needs to observe, construct, verify and deliver. Design Reviewer
traces a feasible first action for the responsible actor with the available
evidence and tools, without running it. Suppose only one command can establish
the source revision. The design can't require that proof before the command
runs or forbid the captures it creates. Design Reviewer returns `revise` for
either conflict, even if everyone previously agreed to the restriction.

The plan accounts for the whole brief but can leave later decisions to evidence.
It identifies the question, safe investigation scope, expected evidence, stopping
point, decision owner, what waits and what would unlock it. `ready` requests
examination of that exact plan. Design `approved` identifies the executable
assignments and exclusions under the accepted brief, with explicit dependencies
for the remainder. It neither clears an unresolved dependency for use nor proves
delivery. A goal can own delivery while its first approval covers investigation
alone. Its Manager then uses the results to `replan` for fresh design approval
before implementing a discovered solution or advancing other unapproved work.
Local redesign needn't reopen a sound parent plan.

Safe deferral alone isn't grounds for `revise`. A material defect, including an
unsafe next assignment, reliance on an impossible path or a decision missing
now, requires revision, not partial approval. A caller that needs incompatible
units can invalidate the design. Another caller that needs the same specified
conversion adds mandatory work, not by itself a reason to revise. The assessment
separates blockers from required work (callers, conditions and observable proof)
and optional improvements. Each fresh assessment resolves prior findings with
evidence, justifies rebuttal or retains explicit obligations with an owner and
proof due before reliance. Dropping a mechanism may remove an objection's
premise, not an observed defect or required control.

During a long design examination, Design Reviewer may develop `design-review.md`
in place, recording judgments, reasons, exact evidence, limits, open questions
and the next decisive check. No interim write is required. After compaction,
applicable reasoning can guide the same examination; changed or uncertain
inputs, criteria or interactions reopen affected conclusions. Notes can
satisfy `updated` without establishing coverage. Every authored exit requires
a complete cited assessment of the exact accepted brief and plan before
`emit_result`. A new examination starts clean and requires fresh judgment.

Both `approved` and `revise` give Manager a turn to consider delivered direction before
another planning round. Queued context identifies a channel, not an authenticated
change of intent. Manager records material direction, evidence, disposition,
remaining scope and next action in `status.md`. After `revise`, even disagreement
with a proposed remedy calls for a concrete correction or split and `replan`
when progress is possible. A split preserves the whole brief, dependencies,
owners and integration. Planner reconciles findings and changed checks against
their sources, including on a direct `replan` from acceptance. Results can change
proposed steps, not requirements. Completed work, sound briefs and applicable
evidence carry forward.

Even on adverse exits, each update gives one current account rather than
amendments the next reader must combine. `plan.md` states the governing
design, constraints, assumptions, dependencies and assignments. `status.md`
distinguishes applicable authority from actual delivery, checks, holds and
unresolved effects. Both retain findings and their evidenced dispositions
and explain changed checks. Open work keeps its owner and proof due, including
deferred and integration duties through replacement, replanning and reentry.

**One brief through delivery.** Lean favors a finite, testable outcome per
assignment. Within the parent's authority, the plan covers required independent
checks, authorized delivery and verification at the actual destination.
Design Reviewer challenges both unnecessary returns for permission and powers
the parent cannot grant. A real outside decision, prerequisite or writer
boundary can justify a return without invalidating the design.

The aim is one activation where feasible, not one pass through the agents.
Planning, child calls, review, repair and renewed examination can all happen
while the calling parent awaits the result. A return to this card's Manager
is internal; dispatching a returned child starts another activation **of that
child** if admitted. This preference neither limits activation counts nor
guarantees completion.

For both project and goal, Planner proposes the order of work in each initial
or revised `plan.md`. Manager chooses what to advance as circumstances change
within the applicable approved design, including on direct reentry to `manage`
from CHANGED, BLOCKED or STOPPED and after each child return. Both respect
owner priorities, binding order, accepted scope, active owners, prerequisites,
safety and node authority. Where order is open, restoring and finishing the
interrupted objective through required checks comes before **any** unrelated
work, even another started assignment. This includes clearing obstacles,
arranging prerequisites through their owners and pursuing viable alternatives.
A [provider refusal](#provider-refusal-and-replacement) isn't a design rejection.
The roles consider reasonable local alternatives, not every possible tactic.
Only a cross-boundary decision, authority gap or lack of a viable local path
calls for escalation. The responsible parent receives the precise decision
needed, evidence, impact, alternatives and resumption condition; root intent
belongs to the operator through Analyst.

On child return or direct entry, Manager distinguishes a missing candidate
from an inability to produce one. Is the obstacle a binding requirement,
tool limit, concrete conflict or local choice? Under sound approval, Manager
corrects stale direction and commissions the observation that can establish
readiness. If the approved design itself prevents that start, Manager records
the evidence and necessary change in `status.md` and uses `replan`, holding
affected work through substantive revision and fresh approval. Neither route
overrides a binding brief. A necessary operator decision is exceptional:
when no viable autonomous route remains, the request identifies the precise
gap, impact, supported way to supply what's missing and condition for resuming.
Changed root requirements need an admitted accepted brief update through
Analyst while stopped or settled-paused.

Before proposing or choosing other work, Planner in `plan.md` or Manager in
`status.md` explains why no useful safe authorized step remains now, the
blocker, impact, owner (explicitly unknown if necessary), next action and
observable condition for resuming. Dependent work waits. Other eligible work
can then proceed, started before new. Return to the cleared scope takes priority
at the first authorized decision without preempting an active owner.
Only among eligible new starts with order open does resolving structural
uncertainty, unlocking dependencies or avoiding likely rework take precedence
over closing many easy items.

One assignment can require assessing the whole brief or comparing evidence
from several children. Manager can request independent observations for that
decision together, but cannot treat a pending child result as settled or
start another assignment to fill out the response.

Only Manager among the four controls children and amends eligible inactive
child briefs. On either handoff, direct reentry, urgent interruption or child
return, Manager compares the exact accepted brief, plan, design assessment,
status and applicable acceptance findings, following earlier decisions as
needed. Correspondence and disposition matter, not version order across records.
A draft, interrupted submission, silence or new version alone clears nothing.
Missing design needed now, outstanding redesign (including `revise`), material
change, major deviation, invalidated assumptions or doubtful resolution call
for a correction or split in `status.md` and `replan` when possible. Manager
withholds affected creation, amendment, reopening, dispatch and submission for
acceptance. Resumption requires a substantive accepted plan update addressing
the cause, `ready` and fresh applicable design approval. This applies even to
replacing a rejected strategy with bounded investigation. Unaffected work and
still-applicable judgments stand. `review_plan` is only for an
intact ready accepted plan needing examination without outstanding redesign,
as after interruption before a verdict or a new brief version leaving it sound.
The graph enforces the visit and record
gates, not that judgment: `manage` retains child powers. No round limit forces
approval or guarantees convergence, timely notice delivery or proof coverage.

Under applicable approval, Manager assigns each check and its exact accepted
source to parent integration or an immediate child's binding `brief.md`, through
intermediate goals to leaves as needed. Scope, conditions, proof and destination
belong in the bootstrap or authorized inactive-child amendment before activation,
not just activation instructions. Manager commissions commands and independent
checks through authorized children. Leaf status reports actual inputs, results,
evidence, limits and missing or failed checks. Parent status tracks owners and
dispositions through corrections, replacement, replanning, changed inputs and
incorporation. Before `ready_for_review`, Manager reconciles obligations,
including deferred work, against accepted sources. Omission or unexplained
replacement doesn't discharge a check. Earlier evidence counts only for
matching inputs and criteria; changes require affected reruns and mandatory
fresh, exhaustive and independent checks still apply.

**When a leaf check stops.** For each material gate, Manager states in the
brief what triggers a hold, which work waits and what proof it needs.
Manager also specifies when the child must stop or return control and
who can clear that stop. Stricter upstream terms carry
through, even a return on the first bad invocation. Manager resolves material
ambiguity with the responsible owner before dispatch. If it surfaces during
execution, Executor holds disputed work and seeks that decision through the
parent, without continuing past a possible mandatory return.

An invocation error before evaluation proves neither a match nor a mismatch.
Where safe and authorized, Executor corrects setup from diagnostics and
authoritative inputs in the same activation. Dependent work waits for proof
on the exact inputs, fresh at use when required. Drift, conflict or failed
admission precludes use and calls for any required escalation, not substitution
or a weaker test. For a substantive failure, Executor pursues useful in-scope
investigation, repair and verification, varying tactics with the evidence.
Independent work continues only where permitted. A diagnostic can expose
masked cases but cannot replace a required run or earn credit for skipped cases.

After a settled ordinary failure, Executor takes the next safe in-scope step
rather than just proposing it. Absent stricter requirements or contrary
evidence, ordinary tool contracts, current coordination and serialized writers
suffice. Executor checks relevant inputs, writable destinations and actual
writer conflicts as each matters, not hypothetical actors or unrelated caches.

If private edits disappear, Executor leaves the affected checkout, index,
staged, untracked and unrelated work and evidence intact. A different path
alone doesn't exclude suspect shared links. In fresh independent private
space, Executor can recover verified work or implement the requirements anew
from a verified permitted base, excluding untrusted checkpoints. An inventory,
old digest or empty patch proves no recovered bytes. The replacement inherits
neither credit for lost work nor approval. Executor reruns affected focused
and combined checks on the replacement and supplies accessible proof.
Acceptance Reviewer judges the actual replacement and exposure to unresolved
effects; historical attribution matters only where relevant to the assignment.
Missing delivery or proof already due calls for `repair` through Manager.

For every authored exit, Executor updates `status.md` after preparation,
preserving failures, partial runs, unreached checks and effects even after
later success. It identifies any missing decision or prerequisite, its owner
(or that the owner is unknown) and the observable condition for resuming.
Once the gates are met, `emit_result` promptly reports the matching outcome
for the **whole accepted leaf**, subject to any binding disposition:

- `done` requires fulfillment. Adverse findings can fulfill a findings-only brief.
- `blocked` requires an unavailable prerequisite, authority or decision and
  no admissible progress left.
- `failed` requires decisive evidence that the assignment cannot succeed under
  binding constraints. A mandatory return, failed tactic, missing proof or
  exhausted attempts alone don't establish that.

These are role judgments, not automatic transitions on command failure.
Executor chooses methods and checks for the asset; even architecture has no
separate leaf review. Acceptance Reviewer independently compares actual combined
delivery, checks, destination and remaining obligations with the accepted
objective, not just the plan. The reviewer retrieves the exact applicable accepted
status, design assessment and plan, reconciles them with the brief and prior
decisions, and investigates omitted or replaced checks.

**One Git candidate can span several commits.** Under the limits in
[Choosing tools and versioned work](#choosing-tools-and-versioned-work),
Lean favors committing each coherent, working change on the Executor's own
authorized private branch as it becomes ready, then continuing the same brief.
There is no required commit count, separate card or routine approval per commit.
Private commit permission grants neither repository access nor staging,
publication, push or shared updates.

Readiness depends on focused checks covering exactly the proposed change,
including relevant new files, tests and documentation, without relying on
omitted work. Coupled producers, consumers and regression tests stay together.
A wider failure calls for investigation, not an assumption that the change
is independent or the assignment has failed. If separation or proof is in
doubt, the work stays together or waits for proof. Binding stops still apply.

Independent Git examination covers the complete change from the agreed base
through the exact final tip, plus any uncommitted candidate work. It includes
earlier changes, tests, documentation, interactions and actual check inputs.
Neither the last diff nor individual passes establish the combined result.
For incorporation, the separately authorized writer checks the destination,
writer turn and exclusion under project policy and matches the base and
candidate to any required prior review. Drift or uncertainty holds delivery
and reopens affected findings, checks and approvals. What actually landed,
affected checks and consumer interactions need separate verification.

**Working assessment.** When substantive findings emerge and investigation
remains, Acceptance Reviewer updates the open `review.md` in place. It records which
criteria are settled and why, exact inputs, evidence and limits, superseded
conclusions, adverse findings, open obligations and the next check that could
change the verdict. A short review can go straight to the final assessment.

Within the same review, findings carry forward only while criteria and inputs
still match. Changes or uncertainty reopen affected judgments. If revisiting
the same material adds no evidence, coverage or decision, the reviewer
consolidates findings and targets the specific unresolved question. Repetition
alone warrants neither stopping nor approval: different ranges, independent
corroboration and required fresh or exhaustive checks can justify rereading.

A substantive draft update can satisfy `updated` without completing review.
When no further check is needed or possible within the reviewer's authority,
the reviewer resolves provisional notes into a complete, cited assessment
before `emit_result`, preserving findings, limits and gaps even on adverse
exits. Each new review requires fresh examination and a clean rewrite.
An unavailable necessary prerequisite warrants `blocked` only when no
admissible progress remains, with impact, alternatives and owner identified.
Only conclusive failure warrants `failed`.

If work or proof is already due but missing, `repair` returns to Manager
for execution or checks, including separate non-author work where needed.
Demonstrated design defects take `replan` to
Planner for renewed design review. Reviewers cannot run commands
or repair the workspace. A verified private candidate may be the entire brief.
When required incorporation rightly awaits this independent review of a
satisfactory combined candidate, `candidate_approved` returns it to this
card's Manager, not to the parent for a new commission. The verdict grants no
write authority. Manager arranges delivery once by the authorized writer, verifies
the exact candidate at the destination
and affected interactions, then returns for fresh review. `approved` means full
fulfillment; DONE requires every descendant DONE or CANCELLED.

If the same leaf owes both preparation and delivery but must return for
outside examination between them, its original brief specifies that gate.
The leaf has no internal reviewer. Only when no admissible progress remains
does it return `blocked` with updated status identifying the exact candidate,
evidence, outstanding duty and prerequisite. The planning card can stay active
through candidate review with that leaf BLOCKED. Once cleared and authorized,
Manager directly activates the leaf again with fresh direction under the same
brief, without reopening. If another authorized writer owns incorporation,
that writer can deliver without recalling a finished producer.

**Evidence and interruption.** Only `review` selects descendant status:
navigation on demand at project, inventory at goal. A sufficient current goal
inventory establishes descendant membership and listed states without rediscovery.
The reviewer walks the subtree recursively when coverage requires discovery
or a walk is explicitly required. With or without a walk, the reviewer uses
primary evidence to independently verify the combined work against the whole
assignment. Freshness covers the reviewed accepted bootstrap, subtree card
stamps (including mailbox changes)
and selected descendant bootstrap/status, not workspace bytes, the reviewed
card's own plan, status, design assessment or correctness. Stale input calls for reassessment
and a rewritten clean review before any accepted diversion. Only Manager and
leaf Executor receive queued notices. Approval diverted by pending notices
remains evidence, not completion; even unchanged work needs fresh final review.
Adverse exits need not deliver notices. The shared limit remains 16 corrective
re-arms per node task.

STOPPED adds `stopped-recovery`, not a saved node. Urgent boundary interruption
can keep the activation and direction while using that entry; root replacement
can start a fresh activation. Ordinary Supervisor and exact-session settlement
still apply. Missing results do not authorize replay or establish effects.
Uncertain Saivage publication is fatal before any follow-up.

### Retained workflow identities

Compare every reached non-tombstoned card, including DONE and FAILED:
type relationships, nodes and states, named agents and scopes, record definitions
and retained evidence. Include the selected globals. Initial publication creates
required session indexes; admission does not backfill missing ones. The selected
Analyst is required, Oversight lazy until established. Startup cannot detect
every change, such as a different node using the same agent. Recovery and work
GC use the configured sessions, not a profile marker.

Profile selection through init is for fresh inputs; neither YAML replacement nor
init switches retained node or participant identities. Before using retained
state, follow the [separately authorized stopped comparison](../runbook/state-adoption.md#selected-configuration-and-prompts)
of the selected graph, participating identities, effective prompts and cumulative
format differences. Equal outer formats do not prove compatibility. Retained
state that matches all selected release contracts does not require migration or
reset. If the comparison establishes incompatibility, remain stopped; proceeding
with that cutover requires a separately owner-requested external migration or
separately consented destructive reset. This source change has no durable bump
and does not establish compatibility for any installation.
Node IDs use the exact lowercase hyphenated form, notably `assess-completion`, goal `handle-notifications`, `add-coverage`, `component-review`, and `system-review`; underscore-bearing outcome IDs remain exact outcomes rather than node IDs.

### Shipped decisions about work and evidence

The bundled roles describe how to exercise existing authority. They add no
runtime gate, outcome, grant, notification guarantee, feeding or retention
change or durable contract. Prepared text and scripted feasibility prove
neither model compliance nor better results. Materialized or custom roles
need authorized stopped reconciliation and fresh compilation; existing-config
init and Run don't install these changes.

#### Choosing the scope of a remedy

Planner, Executor and Reviewer distinguish a warranted finding and its
impact from the proposed remedy. The [simplicity guidance](../architecture/prompts.md#simplicity-within-existing-role-decisions)
favors the simplest coherent design meeting actual requirements. Removing
machinery can be a correction. For optional availability, diagnostic detail
or rare-failure recovery, explicit failure at a safe boundary, capacity
rejection before admission or omission of optional diagnostics may suffice.

That choice still has to preserve failure and effect facts, owned resource
identity and cleanup, independent control, authentication, authorization and
confidentiality. Contention doesn't permit cross-session destruction; unknown
effects don't permit replay or a success claim. Assigned and exhaustive
criteria, original-owner correction, supported early return and bounded
throughput remain binding. Stronger guarantees or weaker requirements need
the requirement owner's decision.

Oversight can advise reconsideration during evidenced non-progress diagnosis.
The `classic-typed` profile also covers unnecessary agent-added work noticed in
ordinary inspection while delivery progresses. It uses normal advice, not a
complexity patrol, separate audit or transfer of strategy.

#### Choosing tools and versioned work

The shared [file-tool preference](../architecture/prompts.md#dedicated-file-tool-preference)
favors available dedicated tools for authorized inspection, search and small
reviewable changes. Executor prefers available `apply_patch` for deliberate
source edits over shell replacements or heredoc rewrites, retaining appropriate
selected `write` and `edit` use, including permitted record work.

Shell remains appropriate within grants for builds, tests, Git, external
commands, generators, legitimate pipelines and operations dedicated tools
can't reasonably serve. Oversight remains inspection-only; Analyst retains
its no-delivery and source-shell restrictions. Absolute reads and discovery
add no mutation rights. Failure or conflict never bypasses tool contracts,
record permissions or confidentiality.

For authorized Git work, Executor favors ordinary high-level operations
that preserve unrelated files and staged work. Ad-hoc advancement of a
checked-out branch ref can leave the checkout and index out of sync.
Destructive cleanup and history rewriting need authorization. This neither
grants Git authority nor requires a commit for every assignment.

Ordinary versioned work favors meaningful source, small faithful fixtures
and goldens, pinned deterministic generators and concise reproducible
research and provenance. Authored non-secret configuration and necessary
full test data remain eligible. Credentials, secret or runtime configuration,
generated runtime state, caches, build outputs, full logs, exhaustive
exploratory captures and duplicated large results stay out by default.
Compact representations still preserve every applicable workload and
assertion. Raw evidence can remain at referenced locations without promised
permanence, mandatory hashes, storage mechanisms or approvals. This doesn't
authorize evidence deletion or change acceptance.

#### Deciding what a check proves

In `classic-typed`, Planner, Executor and Reviewer rely on ordinary OS
and tool contracts from first use unless a binding requirement, concrete
trust boundary or malfunction evidence calls a guarantee into question.
Across nodes, activations and candidate changes they reuse each result by
reference only for claims still supported on matching relevant inputs and
criteria. Material doubt or contrary evidence calls for investigation.

The `classic-typed` Executor verifies actual delivery. Even with unchanged
implementation, changed callers, fixtures or oracle can need focused checks.
Mandatory checks, including explicit fresh runs, remain due. Git object IDs
establish identity and the diff shows changes; ordinary reads and transfers
need no second hash. A commit alone doesn't establish a mutable checkout,
untracked inputs, built artifacts or what ran. Required custody checks still
apply: a pinned external archive is checked against its admission digest,
then that admission can be reused for the same established input.

The Executor enforces actual timeouts, batch bounds and cumulative limits.
`run_command`'s `timeout_ms` bounds waiting, not command lifetime. With
launcher, arguments and relevant environment unchanged, established limit
behavior and confirmation of the invocation can suffice. Terminal status
and separate stdout and stderr distinguish passes, failures, partial or
unreached cases and unknowns. Running previews aren't final results.

Where supported, concise reports give totals, failures and exact evidence
locations without changing command semantics or replacing required full
output or diagnostics. Like Analyst, Executor uses sufficient inline evidence
directly and follows captures within grants for missing detail or partial
streams. A known relevant range can be read directly with the whole returned
`work:///` URL; narrow search is optional and full capture reads remain
appropriate when needed. This adds no output limit or verification gate.

#### After an interrupted project call

With or without a recovery notice, an interrupted call without a recorded
result proves neither success nor absence of effects. Authorized inspection of the affected target
can establish what is complete even without attribution to a particular call.
Phase entry, a commit, process settlement or a partial view alone cannot.
Lean Manager coordinates immediate children; in `classic-typed` and
`classic-git` that responsibility belongs to Planner. Executor verifies
delivery within its assignment. A safe fresh attempt at remaining authorized
work is distinct from replay.

Observation grants no ownership, mutation or cleanup. A possible live writer,
uncertain release, conflicting evidence, access denial or risk of duplicating
a non-repeatable effect can prevent an action and the claims depending on it.
Safe work can continue with failed checks, uncertainty, attribution limits,
missing prerequisites and known owners explicit. A project tool result with
`outcome_unknown:true` differs from uncertain Saivage-owned durable publication:
the latter stops the owner or process before **any** follow-up, including
reads, reporting, cleanup or release.

### Planning, assessment and current status

Prepared role guidance makes the current-node exit actionable: after its work and
required records satisfy the actual contract, call `emit_result` with a supported
outcome and concise summary. Successful reads/edits and prose saying ready, done or
replan neither submit nor accept a result. Further work resolves actual obligations,
new evidence or concrete refusal diagnostics, not repeated readiness paraphrasing.
Intermediate handoffs do not require downstream acceptance outside this node's
brief/gates; complete-scope terminal criteria and independent review remain binding.
Native source correction follows its own verification contract, not product status
or subtree completion. These are instructions, not deterministic loop prevention.

The [convergence guidance](../architecture/prompts.md#convergence-within-existing-role-decisions)
values coherent delivery against requirements over activity volume. Executor
continues permitted actionable work: incompleteness alone isn't conclusive
failure. Research, no-change, typed handoffs and exhausted or unavailable-input
returns retain their evidence and node-specific criteria. Reviewer judges
the requested combined input, not isolated successes or historical verdicts.
Correction concerns the attempted result and diagnostics, not future task
selection or proof of fulfillment or impossibility.

In bundled `classic-typed`, a Planner or recipient Executor corrects reported
violations and required records while retaining valid work. A submission typo
alone doesn't require fresh delivery. Material new evidence calls for revising
affected decisions, work, checks or status before resubmission. Reviewer is
not the recipient: stale rejection calls for fresh assessment and recreation
of `review.md` even if the cue looks unchanged. None of this increases the
[corrective allowance](#exact-node-corrective-budget).

#### Assigning work and amending a brief

Across all shipped profiles, the dispatching parent (Manager in Lean, otherwise Planner) accounts for every immediate child before creation, using current evidence and inspecting missing details as needed. This does not require rereading every body. Accepted obligations and completion criteria determine ownership, not titles, familiar files or prior reviews. Unfinished work and corrections stay with the responsible child. Work outside the current parent's scope returns to its responsible parent through ordinary outcomes or directions, without grandchild administration or a new approval gate.

Analyst and the dispatching parent lead briefs, activation directions and
advisory notices with the useful outcome, necessary scope, evidence and
meaningful acceptance or next action. Parents maintain the enduring child
brief at creation, material amendment and preparation for reuse. They
consolidate superseded wording, distinguish dated snapshots and preserve
applicable obligations, evidence, failures, refusals and uncertainty. This
means correcting relevant stale or confusing assignments, not cosmetic
rewrites of completed work or every brief on every activation. Headings,
short paragraphs and bullets are choices, not a required form.

Prohibitions need a reason and scope grounded in a requirement, authority
boundary or evidenced proportionate risk. Ordinary implementation choices
stay open. Historical failures and refusals aren't permanent bans on related
work. Fresh direction can replace conflicting agent-added direction within
the author's authority, not accepted constraints or independent assessment.
Changing requirements still needs their authorized owner.

In [Lean](#lean-design-and-delivery), Manager uses `create_card.bootstrap_content`
to bind the outcome, decision latitude, destination, shared contracts, writer
limits, dependencies, acceptance criteria, checks, exact sources, expected
proof and conditions for delivery. Manager owns
interactions and uncovered criteria across assignments without reserving
the child's own delivery for another decision. The child chooses tactics and
resolves in-scope findings. An investigation or private candidate can itself
be the agreed endpoint.

At commission, reentry and return, Manager asks which decisions still need
coordination. A goal's Manager chooses its children and coordinates local
planning, challenge, investigation, correction, independent checks and integration.
The caller awaits the actual return. If local tactics repeatedly reach the
caller, Manager reassesses ownership and addresses needless restrictions through
plan correction or authorized brief amendment rather than dictating a workaround.

An existing BLOCKED direct leaf stays with its parent. Manager doesn't convert,
move, clone or cancel it to introduce a goal; a sibling goal cannot control it.
Manager reconciles the owner, remaining duty, evidence and unknown effects,
requiring the exact base, candidate access and writer turn as needed for the
next action. Gaps in custody, authority or writer settlement need reporting
and hold exposed work and claims across siblings, including conflicting or
successor writes and release. They needn't prevent independent reconstruction.
Under a sound brief and applicable approval, Manager directly reactivates the
same actionable leaf with fresh nonblank `activate_card.instructions`, without
reopening. Distinct uncovered prerequisites or non-author checks can go to
separate children. Inherited findings stay with the responsible owner without
silently expanding the leaf's brief.

Lean Manager and `classic-typed` Planner ask whether the requested outcome
would still be needed after correct, complete delivery under the original
requirements. If so, it is distinct even on the same asset. The responsible
parent commissions a new bounded card for uncovered work needing delegation.
DONE normally ends the assignment, but later evidence, even from another team,
can justify reopening the responsible child for an original defect, attributable
regression, omission or missing required proof, followed by fresh checks.
`classic-git` also distinguishes different deliverables from corrections.

Applicable findings and artifacts carry forward as evidence, not inherited acceptance. Activation directions, metadata and cumulative status cannot silently amend the accepted brief. Same-assignment reuse and avoiding clones are guidance, not runtime-enforced scope guarantees. [Provider refusal and replacement](#provider-refusal-and-replacement) distinguishes profile-specific exceptions from scoped operator overrides.
The active dispatching parent can request `activate_card` for an immediate
BACKLOG, CHANGED, BLOCKED or STOPPED child with nonblank `instructions` and
awaits settlement. Only configured globals produce public notifications.
`edit_card` is for genuine immediate-child title corrections, not reopening. It cannot change the brief, parent or type, request a status or activate the child. A real correction on BLOCKED or FAILED incidentally publishes CHANGED before the title update; CHANGED can stand even if that update never completes.
With card-scoped `reopen_card({card_id:"<id>"})`, the active dispatching
parent can reopen only its ownerless DONE or FAILED immediate child. Success
changes only that child to CHANGED; activation requires separate admission.
Actionable BLOCKED and STOPPED need no reopen. CANCELLED cannot resume.
The distinct global Analyst operation retains `reopen_card({cardId:"<id>"})`: while intervention-ready it may target BLOCKED, DONE, or FAILED work and applies the existing target-to-ancestor changed propagation and notifications. The two scoped contracts share a tool name but are not aliases or interchangeable authority.

Lean keeps progress, findings and tactics in the plan, status, reviews and
current direction. Supplying an input or correcting direction needs no change
to a sound brief. Amendment is for a material assignment error, omission or
authorized change to that same objective. A card cannot amend its own brief;
delegated merit belongs to the parent and root intent to the operator through
Analyst. Notices and old verdicts cannot lift binding limits. Manager reassesses
which approvals still apply.

For `classic-typed` Planner and Lean Manager, a binding correction
calls for authorized `write` or `edit` acceptance at the same inactive child's
current `brief.md` URL, after admitted reopening for DONE or FAILED and
before separate activation. Active or settling owners and conflicting open
drafts preclude the amendment. `written:true` with
`propagation:{ok:false,partial:true,error}` establishes acceptance and failed
propagation, not CHANGED, a particular entry or absence of other effects.
The parent can inspect current card and record and proceed under ordinary
admission without repeating the accepted write. Activation follows the
configured entry (`red` for `classic-typed` code, `execute` for Lean code),
not a historical phase.

An edit rejection ends that invocation. A missing or ambiguous match can
lead to a freshly scoped authorized edit with sufficient current context,
not automatic widening, source switching to evade refusal, conflict overwrite
or bypass of denial. Unchanged content doesn't meet an update requirement.
Neither reopening nor direction bypasses record, result or acceptance gates.

#### Project and goal decisions when Planner also dispatches

`classic-typed` and `classic-git` use one shared Planner instruction per template for `project` and `goal`, interpreted against the frozen card-type context supplied at invocation. At `project`, Planner owns the coherent strategy for carrying the owner's complete objective to evidenced acceptance: it maintains coverage, assumptions, risks, dependencies, integration, progress, remaining work, and acceptance evidence through the existing `brief.md` and `status.md` records. The owner's outcome and acceptance remain stable unless the owner changes them. At `goal`, Planner owns local decomposition, ordering, coordination, and repair within the delegated outcome and reports evidence and genuinely cross-scope implications upward; routine local choices do not require root approval.

Goals may add planning value for uncertain or evolving work, several coordinated deliverables, or decisions that should remain outside root context, including serial workstreams; independent review and parallelism are benefits rather than admission requirements. A bounded defect with implementation and regression coverage can remain one terminal assignment, and a small project or isolated bounded crosscutting assignment may use direct root leaves. Even with workspace tools, the Planner's role is coordination, investigation through selected readers, evidence assessment and permitted record work. Delivery edits, commands, builds and tests belong to executing children.

Project Planner weighs apparent tension against owner intent, accepted
objectives, benefit, cost, impact, reversibility, materiality and binding
constraints. Ordinary technical, architectural, sequencing and tradeoff
decisions belong there. Material objective or binding acceptance changes
and genuinely external choices go to the owner with a focused question and
any useful recommendation. Goal Planner returns cross-scope remedies or
needed requirement decisions to its parent with evidence, impact and the
decision needed, retaining independent obligations. Safe authorized work
can continue.

Planner retains integration and the parent remainder when delegating bounded
outcomes. Narrowing acceptance requires actual brief-owner adoption through
supported operations. Actual authorized admission can fulfill the same
preparation-only wait, never a distinct approval or accepted constraint.
Readiness, notices and quoted claims establish neither.

Outside [supported replacement](#provider-refusal-and-replacement), Planner reserves `cancel_card` for obsolete or explicitly rejected direct-child approaches. Cancellation requires explicit rationale and current tool and lifecycle admission; it is not scheduling deferral. Cancellation is terminal and cannot be reopened. It does not supply missing work products, review or acceptance and cannot hide failed tests or unfinished obligations.

The Planner assesses findings separately from proposed remedies and considers simpler alternatives at real design decisions, even after approval. It corrects its own planning and citation errors and routes delivery repairs through responsible children. Applicable independent judgment concerns the stable combined repair, not each intermediate edit. Research delivery, implementation, evidence promotion and project acceptance remain distinct. The Planner can remove unnecessary agent-added sequencing without lowering acceptance, losing exhaustive obligations or discarding genuine dependencies. Unrelated scoped implementation need not wait for all-goal signoff.

A failed tactic does not disprove the strategy. A different goal needs evidence of a substantively different useful path to the unchanged outcome, not relabelled failure. For ordinary in-scope correction of DONE work the owning Planner normally reopens the same immediate child and separately activates it with corrective direction. Another attempt after FAILED or BLOCKED needs a reason it can now help, not necessarily a redesign. STOPPED is interruption, not evidence that the tactic failed.

#### Ordinary failure or a missing prerequisite

At return or recovery Planner compares actual work, errors and known effects
with the accepted brief, criteria, direction and upstream objectives. FAILED
or BLOCKED isn't automatically the parent verdict. A different in-scope tactic
needs no new brief, goal or approval by itself. A locally absent tool may
still be available through authorized delegation. A genuine missing prerequisite
or safely evidenced absence of an admissible path can justify stopping;
proportionate investigation requires neither exhaustive search nor forced
success. Each profile retains its own review obligations, not self-approval.

In `classic-typed`, after an ordinary failed or inconclusive step
each active ancestor reassesses its own obligations. Planner pursues the unmet
requirement, not necessarily the failed method. A failed tactic or BLOCKED
label alone does not justify switching. The same priority applies to the
permitted remainder after a [provider refusal](#provider-refusal-and-replacement);
an ordinary failure remedy cannot establish permission.

At project `assess-completion`, actionable work returns to `plan` via
`replan`, not direct dispatch. Where dispatch is permitted, new evidence,
corrected direction, available inputs or a cleared transient obstacle can
justify another attempt through the responsible immediate child after FAILED
or BLOCKED. Reopening alone can't. This is judgment, not runtime admission.

When no useful authorized route remains for an item, `status.md` and the
handoff identify the gap, evidence, impact, what would enable progress and
who can supply it, including unknown ownership. Planner updates status and
submits for the whole node. `blocked` needs a necessary missing external
input, authority, capability or decision and no admissible progress there.
`failed` denotes conclusive failure under the generated contract, including
infeasibility under binding constraints.

Leaf returns have narrower scope. In `classic-typed`, independent test
findings needing another owner's correction can warrant `blocked`.
`code-green`, `data-implement` and `test-repair` also allow `failed` after
materially distinct reasonable attempts without convergence or a justified
next attempt. Local exhaustion doesn't establish global impossibility.

Root can reactivate an actionable BLOCKED goal or reopen and separately activate its own DONE/FAILED goal so that goal's Planner can repair its children. Root cannot reopen grandchildren or reparent cards. The Planner considers reasonable in-scope alternatives without having to try every tool or prove that a remedy will succeed. It escalates a necessary external decision or unavailable input, authority or capability, not incidental tension or routine engineering judgment. A gap holds up dependent work; `blocked` requires no admissible progress at the planning node.

Planning records and available evidence inform when the Planner explicitly selects an eligible immediate child. Neither sibling order nor another card's status alone starts that child or proves that usable inputs are available. Where work needs actual delivery, the Planner still needs the applicable completion, export, review or incorporation evidence before dispatching the consumer. Fake metadata, pretend credit, weakened upstream acceptance, cancelling failures to hide progress, and bypass of cancellation, security, or enforced admission limits remain forbidden.

#### Provider refusal and replacement

`activate_card` can succeed as a tool with `data.outcome:blocked` and
`data.result.kind:content-policy-refusal`. The [pinned retry and marker](#primary-refusal-settlement-and-global-ingress)
belong to one actor invocation, not multiple parent dispatches. Neither
triggers automatic reactivation or replacement.

**Lean and `classic-typed`.** Lean Manager and the typed Planner distinguish
this receipt from denied admission, internal `compaction-summary-blocked` and
transient failure. Clearing a transient obstacle can justify another admitted
attempt, not a safety conclusion. They compare
the safe summary with current cards, accepted briefs, direction, status,
outputs and effects within existing grants. `evidence_url` is an operator
reference, not access, explanation or permission. An unexplained refusal
leaves cause and applicability unknown. A false positive is only a hypothesis;
missing detail neither bars nor authorizes the assignment. The parent takes
genuine permission or requirement questions to their owner and advances
independently permitted work. Explicitly refused or evidently disallowed
operations stay excluded, including by rephrasing, disguise or a change of
agent, card or provider.

The same assignment stays with its responsible child first. The parent
credits verified progress without replaying unknown effects and resolves
ownership and verifies required state before conflicting or successor writes,
release or dependent claims. Uncertain Saivage-owned durable publication
instead remains immediately fatal in the affected owner/process before any
follow-up, including inspection, reporting or cleanup.

**Lean** favors prompt reactivation of the responsible child after an isolated
unexplained refusal for clear, independently permitted work under applicable
approval. No diagnosis, change of method or separate justification is required.
Manager compares progress between activations against the actual objective,
candidate and checks. Implementation, completed checks, new findings (including
adverse ones) and narrowed uncertainty count. An unchanged survey adds nothing;
a different question, new coverage or a required fresh check can justify
another read. Missing evidence alone doesn't establish a stall.

Work can continue through intermittent refusals while it advances. Recurrence
of the same obstacle without progress calls for a different tactic, not a
fixed retry sequence. Manager can vary permitted means or split distinct
obligations while preserving dependencies, custody and integration. Only
obstructive stale reasoning warrants considering a targeted conversation
restart. Unresolved operations and their dependencies wait. A decision covers
only the question and inputs it addresses; project authority cannot waive
provider policy.

**`classic-typed`** still calls for its Planner to explain why progress is
plausible. In both profiles, with a sound brief, nonblank
`activate_card.instructions` correct stale direction
and clarify purpose, scope, limits, evidence and remaining criteria. A binding
change needs an authorized consolidated amendment first. Ownerless DONE or
FAILED requires successful `reopen_card` to CHANGED before correction;
actionable BLOCKED or STOPPED needs no reopening. Activation is separately
admitted at configured entry. The parent waits for the actual return and
reassesses it.

Repetition alone never warrants replacement. The parent needs evidence
that correction and reuse cannot work and a fresh assignment would solve
a card-specific obstacle such as genuine mis-scoping. Before cancellation
the parent accounts for affected descendants, owners and evidence availability,
secures needed outputs independently of cancelled-card scratch and records
references, results, findings, failures, refusals, effects, unknowns and open
obligations with a concrete continuation owner in `status.md`. If handoff
would strand work, is unsafe or requires unsupported replacement, the parent
keeps the card and reports the gap.

`cancel_card` requires a supported immediate-child purpose, explicit rationale
and admission. It can terminate cancellable descendants deepest first,
preserves DONE and CANCELLED and moves no children. Only after confirmed
cancellation does the parent use `create_card` with complete `bootstrap_content`, then normal
activation for the same objective. There is no atomic transfer or parallel
duplicate. On denial, partial cancellation or failed creation or activation,
the parent retains responsibility and reports known effects, uncertainty and
the next safe action where permitted, without assuming transfer or repeating effects.

In `classic-typed`, status and the concise `emit_result` summary identify the affected card,
objective and operation as known, observed outcome, supplied locator, established
effects, uncertainty, decision and next owner. Lean Planner proposes recovery
in `plan.md`; Manager owns `status.md` and dispatch. Their required record
updates and handoffs carry material evidence, supplied safe references, limits,
unresolved effects and needed decisions as relevant, not a separate refusal
report. These handoffs distinguish facts from hypotheses and omit secrets
and private responses, even paraphrased. A draft isn't acceptance or submission.

**`classic-git`.** Its Planner still checks whether the work is evidently
disallowed. If not, it retries the card to resume work and, on another refusal,
calls for cancellation and recreation from scratch. Concealment or
misrepresentation to evade refusal remains prohibited.

Replacement qualifying under the applicable refusal guidance needs no separate
override. Independently, an explicit [scoped override](#scoped-operator-overrides-of-local-guidance)
of reuse can request supported same-assignment replacement without invented
novelty. Neither route bypasses safety or caller-specific admission. Cancellation
doesn't erase history; a new identity inherits neither history nor acceptance.
Earlier evidence retains its actual applicability and unresolved obligations remain.

#### Current status and evidence handoff

Planner and Executor use `status.md` to answer what has been delivered and
accepted against the brief, what is proposed or still in progress, and what
remains to do next. Even a complete status identifies delivery, acceptance
and supporting evidence. Reviewer independently evaluates evidence and
writes its own review, not status.

Conversation remains the work history. Status is neither a diary nor a
prepended continuation inventory, and a separate log or history document
cannot take over that timeline. Actual deliverables and necessary primary
evidence remain permitted. Consolidating superseded sections keeps actionable
scope, material decisions, blockers, uncertainty, failed or partial checks
and evidence applicability explicit. Precise references to work products and
accepted record history can supply detail, not hide outstanding obligations
or qualifications.

In `classic-typed`, provenance identifies the candidate or release, tests,
fixtures, oracle, scope, results and limits relevant to the decision without
reconstructing chronology or requiring every old capture. Other profiles
retain their own identity wording. A pass on another input doesn't close a
gap. Current ownership, unresolved effects and cumulative accounting remain
visible where needed for the conclusion or safe continuation. Consolidation
neither confirms cleanup or release nor restarts an accounting period.

The [before/after example](../architecture/prompts.md#illustrative-status-consolidation)
imposes no headings, length quota, artifact per action or acceptance gate.
A summary can't replace a required deliverable. History, permissions,
record mechanics and retention are unchanged.

In bundled `classic-typed`, the Planner and authorized Analyst keep the complete
enduring assignment and essential evidence in `brief.md`, not a transcript or
general procedure. The Planner's nonblank activation `instructions` supplement
the brief with current inputs, interactions, remaining criteria and checks,
distinguishing independent assessment from authorized repair. Neither direction
nor a result summary amends the brief.

This Planner ties added checks, proofs and approvals to requirements,
authority boundaries, concrete effects or evidenced proportionate risks.
Leaving unrelated work untouched doesn't itself require auditing it. Planner
can revise unnecessary agent-added constraints and planning assumptions within
its authority. Direction replaces superseded direction; accepted briefs bind
until properly amended. Correcting the means neither passes failed checks nor
waives another owner's requirements, concrete controls, required evidence or
independent acceptance. This guidance adds no runtime gate.

The `classic-typed` Planner and Executor continue and update `status.md` after preparation
even on adverse outcomes. Status describes the current result without relying on
an earlier handoff and cites the immutable verdict URLs on which it relies.
Once the node's work and gates are met, `emit_result` carries the outcome,
decisive evidence and qualifications rather than repeating the record. A draft
edit or statement of readiness is not submission or acceptance.

For child handbacks in the bundled `classic-typed` roles, permitted
record text can carry substantive findings but cannot replace required primary
bytes. Current `status.md` carries the exact established locator and purpose of a
still-needed card-work dependency, not the file it names. When the parent
needs those bytes, the handback identifies the original `cardwork:///` address
or an established read-only `work:///` evidence address, as appropriate to the
recipient's selected workspace read grant and normal path admission. The
recipient checks the actual bytes when its judgment depends on them. A surviving
locator or an accepted record establishes neither access nor usable bytes.
When required bytes are unavailable or lack a suitable authorized destination
or recipient read route, status identifies what is missing and what it prevents,
and the handback routes the gap through the responsible owner or an existing
node outcome without crediting delivery. Missing optional scratch does not by
itself block progress or reopen settled work. This is bundled prompt
guidance, not a new runtime gate or a claim about installed prompts.

The `classic-typed` Executor keeps disposable output in work. A [qualifying current
reference](../runbook/work-gc.md#record-a-concrete-dependency) can protect
an exact concrete card-work dependency from collection; global stash and
capture citations confer no advisory protection. A required lasting product
belongs at its ordinary authorized destination outside `.saivage/work`,
without guaranteed availability or persistence. This grants no additional
access and doesn't require copying or committing a product.

#### Recovery and dispatch

In `classic-typed` the shared Planner owns generic project/goal responsibility, strategy and remedy judgment, complete direct-child inspection and reuse, lifecycle repair order, metadata boundaries, blocker materiality, configured capability limits, and operation-result handling. Typed plan and recover prompts are current-node deltas: plan assesses the current brief, status, children, records, delivered context, and review evidence before choosing a current outcome.

In `classic-typed`, project and goal Planners in `recover` assess the current accepted brief against durable facts, applicable evidence and delivered context. The shared role supplies the `status.md` update requirement; each task distinguishes its own outcomes. The task for a given card type is the same on fresh STOPPED entry and urgent interruption. The `AgentExecutor` transition preludes, not the tasks, distinguish the two: the fresh STOPPED prelude describes the discarded prior graph position; the urgent interruption prelude describes the interrupted node and preserved activation. Selecting `recover` on interruption does not start a new activation. The node prompts do not repeat or replace the shared child-management policy.

On both paths the bundled `classic-typed` shared recovery transition calls for using current facts and delivered context, accounting for possible effects without replaying interrupted calls or assuming phase success. STOPPED alone proves neither safety to activate nor blockage.

On both paths the project and goal `recover` tasks call for reassessing priorities. For retained work, the Planner considers what the responsible immediate child can advance under its accepted brief at its configured entry, including diagnosis. The Planner pursues the next authorized step to obtain or supply a missing prerequisite for that assignment, identifying who can take it. Decisions beyond its authority go to the responsible owner; unknown ownership or an unavailable answer leaves the prerequisite unresolved.

The bundled `classic-typed` Planner applies the same priority in project and goal `plan` and `recover`, including after each child return, and in goal `handle-notifications`, which still requires renewed review for completion. At project `assess-completion` the Planner records actionable remaining work in status and submits `replan`, without dispatch. Owner priorities, binding order, accepted scope, active owners, prerequisites, safety and node authority come first. Where order is open, restoring and finishing the interrupted objective through required checks precedes even unrelated work already started. This includes clearing obstacles, securing prerequisites through their owners even as separate work and pursuing viable alternatives.

Before switching, the Planner records in `status.md` why no useful safe authorized step remains now, the blocker, evidence, impact, owner (explicit if unknown), next action and observable resumption condition. A missing diagnostic or token attempt alone doesn't suffice; futile retries and exhaustive search aren't required. Dependent work waits. Other eligible work can then proceed, started before new. Return takes priority at the first authorized decision after clearance without preempting an active owner. The Planner explains material priority changes.

Only among eligible new starts with order open does the `classic-typed` Planner favor resolving material structural uncertainty, unlocking dependent work or avoiding likely downstream rework over closing many easy items. A small decisive check can outweigh a difficult isolated task. This guidance neither sets runtime order nor guarantees what prompts are installed. Existing node and tool admission still apply.

In `classic-git`, a `test` child uses `execute`. Unfinished independent assessment stays separate from authorized repair. Neither the typed test handback for another owner's correction or reassignment nor the `diagnose` → `verify` route applies. In typed test workflows, the configured re-entry, retry limits, owner handbacks and verification gates still govern.

In `classic-git`, goal plan likewise coordinates remaining work against current evidence before direct completion or review; child count alone does not choose the outcome. Project plan/recover instead request assessment or review before closure. The `execute` node satisfies the scoped brief with relevant verification and evidence, permitting a justified no-change result rather than manufactured edits. The typed code refactor handoff carries accepted green or already-green evidence into the existing conditional verification policy; it imposes no unconditional rerun. Correction guidance repairs the diagnosed result or required-record violations using the supplied remaining attempts, without automatically repeating otherwise valid delivery.

#### Assessing the whole objective

In `classic-typed` and `classic-git`, Main Planner at `assess-completion` reconciles the current accepted owner brief, remaining plan/status, direct-child delivery, applicable accepted review and underlying evidence, and delivered owner context. Bounded report/inventory, child or milestone acceptance is not necessarily project-objective acceptance; a bounded request does not silently replace the objective.

Assessment updates `status.md` (`continue/updated`) with actual fulfillment/acceptance, evidence and applicability, meaningful authorized work remaining and the next scope or precise blocker. It neither implements nor activates children. If actionable authorized work remains under the current objective, including work explicitly required beyond an accepted milestone, the Planner submits `replan` as soon as `status.md` reflects that assessment. No further readiness edits or additional review are needed merely to return to planning.

In `classic-git`, assessment calls for `admit_review` when the objective appears fulfilled but necessary independent acceptance is absent or no longer applicable; the bundled `classic-typed` decision is described below. Legitimate direct-evidence completion remains available, never as a bypass of required review or outstanding findings. A fulfilled finite objective with no continuing obligation can finish. If a material conflict or unclear continuing scope needs an owner decision and prevents further admissible progress, the Planner returns BLOCKED with that exact decision and known accomplishments rather than inventing goals or cycling indefinitely. Incidental tension alone does not block useful work. This is a configured assessment responsibility, not a deterministic product-quality guarantee.

`complete_reviewed` requires applicable review accepted in this activation and promotes the real Reviewer's executor/node/outcome/summary through `latest_node: review`, while terminal exports come from assessment's accepted Planner `status.md`, citing the immutable review. Reviewer alone authors/accepts `review.md`; no verdict is copied or reaccepted by Planner. Direct/blocked/failed assessment results remain Planner-attributed. Changed work/input needs replanning or fresh review. Historical review cannot supply latest-node promotion after STOPPED re-entry; urgent interruption still enters `recover`, not the removed project handler.

In bundled `classic-typed`, goal plan or recover can select `complete_direct` when sufficient current evidence satisfies the full accepted brief, the subtree is eligible for closure, and no independent review obligation remains, regardless of child count. The existing runtime gate for a DONE result requires every descendant to be DONE or CANCELLED. A known descendant in any other state, including STOPPED, is a closure gap even if delivery appears complete.

In `classic-typed`, project `plan` and `recover` cannot complete directly. The `assess-completion` prompt calls for sufficient current evidence of fulfillment of the entire finite objective, an eligible subtree and no outstanding finding, continuing obligation or required independent judgment for `complete_direct`. This path promotes the current Planner assessment and exports its accepted `status.md`, not a Reviewer result.

On a child handback, the Planner assesses the result against the child's assignment and uses evidence that still applies. A material intermediate question that still needs an independent answer can call for a focused non-author check of the relevant input against the relevant criterion through the responsible owner's authorized route. The findings inform the work but do not replace required Reviewer acceptance.

The bundled `classic-typed` Planner selects `admit_review` for an independent judgment on the whole current goal or project when the full accepted brief appears delivered, the subtree appears eligible for closure, and that judgment is still needed. This is a prompt-level readiness decision based on current evidence, not approval or a separate scan. The runtime DONE gate does not run on `admit_review`. Project plan and recover can select `admit_review` directly under these conditions or select `assess_completion` to reconcile the objective. Before selecting `admit_review`, the Planner records the outstanding independent decision in `status.md` and points to it in the result summary. For each accepted child review it relies on, status cites the immutable review URL, the portion established, the applicable inputs or delivered candidate, and any material limits. The accepted edge provides the summary and the immutable same-card Planner status pointer, not the body or a recursive feed of child verdicts.

Both `lean` and `classic-typed` select on-demand delivery for `project.review`.
In `classic-typed`, whether `admit_review` comes from `plan`, STOPPED `recover` or `assess-completion`,
the same Planner handoff focuses the investigation without limiting it to
cited work. The Reviewer can retrieve accepted evidence and trace uncited
branches through committed card versions. Goal review still receives the
inventory; architecture has no descendant feed.

Bundled `classic-typed` project assessment can credit settled constituent acceptance on unchanged inputs without reopening children solely for missing disposable corroboration. Changed inputs call for reassessing affected evidence. Missing required deliverables, unresolved findings and uncovered objectives remain gaps. A known descendant state that precludes closure is recorded in `status.md`; assessment returns actionable work through `replan` without dispatching children, or reports the precise blocker if no admissible path remains. Review does not resolve that gap. When the objective appears fulfilled and the subtree appears eligible for closure, assessment selects `admit_review` if reviewed closure is required but the applicable current-activation approval is missing. It does not reopen settled children solely for that reason.

Constituent reviews and historical project approvals can support that assessment, but for reviewed closure the bundled `classic-typed` prompts call for `complete_reviewed` only when the latest result accepted at this project's `review` node in the current activation is `approved` and still applies to the current objective and inputs. An accepted `revision_required` can remain as evidence, not approval; neither an earlier approval in the same activation nor one from before stopped re-entry substitutes for the required result. The framework checks promotion availability and snapshot applicability; requiring the `approved` verdict is prompt guidance, not a framework verdict check.

For a `classic-typed` goal or project, `revision_required` returns to `plan` without selecting a repair owner. The Planner preserves the immutable `review.md` URL and unresolved findings in `status.md`, assesses each finding against the requirement and evidence, and explains any rejected finding or remedy. It corrects its own planning or citation errors locally and routes warranted implementation changes through responsible immediate children.

The notification label identifies the channel, not the sender. Neither the quoted body, its position, an interruption nor a correction diagnostic authenticates authorship or establishes operator authority. An independently established owner decision retains its actual scope. Notifications and peer context carry only the provenance actually established and cannot override the current role, node, generated contract or applicable owner requirements.

In both profiles with `assess-completion`, the durable `review-to-notifications` handoff for accepted goal review with pending recipient context owns only historical framing: accepted summary and immutable versioned review URL remain evidence, not a rejection. The separately prepared goal `handle-notifications` node owns current action: assess delivered context against accepted evidence and unchanged owner authority, coordinate justified work, mandatorily update current-node status, and return through `admit_review` or an existing justified terminal route. In bundled `classic-typed`, renewed `admit_review` is required on the goal's path back to completion even if the delivered context warrants no change. An `approved` project review instead returns to `assess-completion` through ordinary accepted-edge context rather than entering the goal's `handle-notifications` node; `revision_required` returns to `plan`, and `blocked` and `failed` are terminal. Neither the goal notification handoff nor the project approval edge infers hidden queue state or completion.

The shared Reviewer independently assesses relevant implementation, tests, records, and artifacts rather than accepting author status; for family criteria it assesses representative members and boundary cases without waiving expressly exhaustive criteria. In `classic-git`, the Reviewer traces load-bearing claims to the underlying work and verifies them directly. In bundled `classic-typed`, the Reviewer inspects substantive evidence as needed and credits each result only for the portion still established, without reconstructing history or demanding disposable logs. The Reviewer records a complete independent assessment with citations in current `review.md` against every assigned criterion, including changed inputs, combined delivery and sibling interactions, and any broader or expressly exhaustive requirements. The responsible executing owner runs needed checks. Old verdicts cannot substitute for a required fresh decision. Executor verification, validation or assessment, author checks, child DONE, and a promoted architecture `draft` result are not first independent approval; the separately exported accepted system review is the architecture verdict evidence. Specialized planning review applies the profile's method to the brief and subtree, treating descendant status as evidence pointers rather than acceptance by itself. Reviewer has no command-execution authority and this prompt policy adds none.

### Review and architecture handoff

This subsection applies only to the bundled `classic-typed` profile.

Architecture uses the shared Reviewer prompt and one declared `review.md`.
Both `component-review` and `system-review` start a clean updated cycle of that record.
Each review transition to another node carries the immediate accepted outcome, immutable `record:///review.md?card=<id>&v=N` URL and separate authored summary, followed by any edge prompt. The destination task is prepared separately. Component approval goes to the Reviewer at `system-review`, not to the Executor. Either `revision_required` goes to the Executor at `draft` with the assessment that requested revision.

In bundled `classic-typed`, the Reviewer considers the component summary when available and inspects the corresponding accepted assessment. The independent system `review.md` records the component verdict, material qualifications and exact immutable component URL. On a return from `system-review`, the framework selects the system version alone. The component citation is authored evidence in that record, even if omitted from the system summary. Reading an accepted version retrieves the assessment, not the submission summary. Missing summary wording after compaction does not by itself block review; missing required evidence cannot be assumed.

Only system `approved` with pending recipient context returns an approval to `draft`. This withholds completion without reversing the verdict for the scope reviewed. Entry, a notice, readiness or an earlier approval alone establishes no current verdict. In bundled `classic-typed`, the Executor synthesizes material review feedback, dispositions, remaining work and relevant established immutable citations in `status.md`, addressing findings and delivered context or explaining why no change is warranted.

Even an unchanged proposal needs fresh component then system review after a return. Only system `approved` without pending recipient context reaches DONE, promoting the latest accepted `draft` result and exporting the final accepted system `review.md`.

### Participating identities and installed inputs

Card-type identifier syntax alone does not establish membership in a compiled workflow.
Startup resolves every reached active canonical card against the selected compiled map and fails if its type is absent; parent/type admission follows from the reached active parent's compiled workflow. A reached retained tombstone is strictly consumed and terminates traversal before workflow, record, or session admission for that card or any descendant behind it.
The full ordered compiled vocabulary, always including `project`, supplies the Analyst prompt, Analyst `create_card` schema/preflight and both global-Analyst and card-agent `list_cards` schemas.
Planner `create_card` instead exposes `type` as an enum in the node's `childCreationTypes` order. An empty set omits the tool. Unknown types fail argument validation, as do `project` and other configured types outside that set that `list_cards` accepts as filters.
Analyst `create_card` requires one exact existing parent card ID; omission, `null`, and malformed card IDs fail invocation-schema admission.
Analyst and Planner creation accept type, title and bootstrap content; Analyst
additionally supplies the explicit parent while Planner infers it from the session.
Both strict `create_card` schemas reject `depends_on`, even `[]`, before execution.
Neither accepts priority, urgency, tags or a generic related-card list. Strict
canonical-data errors, unexpected downstream errors and publication uncertainty
retain their existing boundaries rather than becoming argument rejections.

Current `get_card` sections are exactly `summary`, `workflow`, `children` and
`records`. Bounded scalar `summary` and `workflow` reject any supplied position,
including all-zero. The authorized current `children` and declared-record
metadata `records` collections accept optional position. A record locator does
not grant access to the body. `get_card_version` sections are exactly
`summary` and `children`. Its scalar `summary` rejects every supplied position,
including all-zero; after a supplied-position error, remove it rather than retrying
it. For a collection, omit position for the first page and copy a non-null `next`
unchanged for the same section over stable input. Historical `children` pages the
complete stored carrier, including retained tombstoned links, and does not establish
current liveness. `list_cards` filters are exactly status, type and parent, plus
paging controls.
Vocabulary membership is not creation authority: Analyst `project` calls with an explicit parent still reach the one-root domain denial. A valid Planner type does not bypass live parent, workflow or depth admission.
The fixed project root is published only by bootstrap and cannot be created by an agent tool.
`list_cards` rejects an unconfigured scalar or array filter at invocation-schema admission before its shared executor filters cards.
Removing the prerequisite field does not change the shipped nine-name card-type
vocabulary used by the prompt and tool schemas.

Changing templates/maps/types or matching prompt/config inputs requires stopped reconciliation (fresh init only under its own preconditions) and authorized start. Identity-retaining prompt/route/tool/host/port/edge/outcome changes require no reset solely from the identity rule; independent format cutovers still apply.
After initialization, renaming/removing/replacing/changing scope of participating card agents, selected Analyst changes, rebinding reached-card nodes to other named agents, or renaming/removing/replacing workflow node/state identities is incompatible adoption. Choose separately consented complete reset or explicitly requested external migration before use. This applies to reached active cards including non-tombstoned DONE/FAILED, not just running actors. New types/unused declarations/changes not altering existing participating identities remain outside that predicate.
Startup strictly admits retained generated state against the newly resolved effective map. It requires the exact current selected-Analyst index and every distinct node-agent index derived from each reached active card's compiled workflow. Missing expected indexes reject rather than being created; this catches some identity changes and incomplete or lost first publication, but it is not a comparison with prior configuration and does not certify that every identity was retained. In particular it cannot generally detect same-agent node-ID changes or changes whose newly expected indexes already exist.
Removing the former project `handle-notifications` identity to adopt shipped assessment therefore requires separately consented complete reset or explicitly owner-requested external offline migration when the retained project is reached and non-tombstoned, including DONE/FAILED. No evidence that the handler ran is required. Stopping and reconciling YAML/prompts alone is insufficient; unchanged family formats, successful compilation/startup/readiness and preserved custom guidance do not certify adoption. A reached tombstone terminates admission as above; unused declarations remain outside the participating-identity predicate. This source change authorizes no live adoption or historical DONE correction.
If a reached active type is absent, parent/child policy no longer admits the linked
relationship, or a required session index is absent, startup fails before subsequent
app-log/provider/current-conversation/record consumption. Card JSON has no torn-tail
permission. Prior lifecycle-lock publication, configuration/template materialization,
identity work and any completed initial publication are not rolled back. Later
owning growing-file admission can truncate a fully validated torn tail before a
still later failure; successful earlier consumption is not a transaction.
The operator may restore compatible inputs, or choose separately consented reset or explicit external migration for incompatible adoption. Saivage itself has no migration/probing/fallback/aliasing/compatibility/normalization/merge path; current-format exact-target repair remains separate, not identity conversion.

Selected Oversight remains lazy, outside startup required-index admission. Changing a never-used unpublished Oversight identity needs no reset solely because unrelated card/Analyst history exists. Replacing known published Oversight history is operator-assessed incompatible identity adoption with the same reset/external-migration choice. No scan/inventory/prior-identity detector or startup certification is added.

### Prompt packaging closure

Bundled prompts live in per-template trees under `src/config/system-templates/<name>/prompts/`.
Packaging compiles each registered template standalone against its own source prompts root, observes the bundled agent, process, and direct-fragment artifacts actually selected, and requires that template's physical tree to equal its sorted compiled closure exactly.
Each template's physical prompt tree matches its complete compiler-observed source closure. Lean selects 33 files including seven roles, eight project-guidance fragments and seven type-specific `execute` hosts. `classic-typed` selects 65 files including staged leaf tasks, project-scoped specialized plan, recovery and assessment, shared goal notification handling and architecture notification return. `classic-git` selects 33 files including native source/global guidance and correction hosts. Both alternatives have five roles and six project-guidance fragments. Each copied tree is independently compiled and checked against its own closure and source bytes, not another profile.
Startup strictly composes the selected direct hooks and freezes the result. Existing materialized prompt trees remain instance-owned and are not upgraded by `init`; no hook is injected into a custom prompt and no automatic reconciliation occurs.

Prompt scope is a discriminator—global agent, workflow agent with card type, or process with card type—not a pseudo card name.
Therefore a configured card type literally named `global` receives ordinary card-specific agent, process, and fragment tiers and workflow/process placeholder rules, while the global Analyst remains shared-only.
A workflow with nonempty `permitted_child_types` is the existing capability used for Analyst record-edit ancestor notifications.
Analyst creation always uses its required explicit parent card ID.
Parent-agent creation remains separate: its current parent is inferred from the active session (Manager in Lean, otherwise Planner in bundled workflows) and cannot be supplied.

### Record and edge acceptance

Records are arbitrary configured safe Markdown names, not three code-owned slots.
Each record owns a strict format-3 `record-head` and immutable format-6 `accepted-record` predecessor documents with exact card/name/format/schema identity and discriminated author. Current-only baseline0 cannot coexist with draft/acceptance. Drafts have explicit document/target versions; draft0 and empty drafts cannot be accepted. Bootstrap first-publishes factual accepted1 then head. Open/edit/close/discard advance mutation revision independently of consecutive accepted document versions; already-open open is a strict-read no-op. Baseline/draft history is not retained. Historical accepted projections have null head/revision, never an inferred mutation number. Each mutation freshly reads exact current authority; no carried write token exists.
Every successful acceptance freshly proves its exact active card and stores observed `accepted.card_version_seq` plus the selected immutable ordinary reference, exposed as `card_history_version` and `card_history_entry_id`. Observed current 3/history 1 stays (3,1), not a fabricated card artifact 3.
Global Analyst mutations resolve explicit card/definition, require configured writer glob and operation-required tools (`write` for whole writes, `edit` for edits), reject an existing workflow draft, and synchronously first-publish acceptance then replace the head before existing lifecycle effect/record-specific propagation. Subsequent admitted corrections remain possible while CHANGED without Run/activation; unchanged content rejects and each success can emit distinct notices without repeating changed transitions. Record Webfetch requires both `webfetch` and `write`, sharing read-only preflight and fresh final admission, not an exemption or carried write authority.
Card detail, Files, REST, live sync, and Cards UI all use the selected card type's ordered descriptors and exact dynamic record names.

Every node edge uses one acceptance algorithm.
All requirements, descendant freshness, terminal completion, promotion, and exports are validated before mutation.
A terminal edge alone claims the terminal winner before closes.
In declaration order, the framework closes each eligible open agent requirement once and reuses the validated acceptance for each already closed requirement. Downstream context, accepted URLs, and terminal exports use those exact close returns or retained acceptances without rereading.
Primitive-classified close uncertainty permits no later close, read, transition, correction, accepted result, lifecycle publication, parent settlement, or Supervisor halt; the first fatal boundary exits.
Successful terminal routes promote this visit's accepted result (`current`) or the latest result accepted at the named distinct predecessor in this activation (`latest_node`). Neither mode selects a result from before STOPPED re-entry. Lifecycle state and `activate_card` return ordered exported record references from the terminal source in both cases. Ordinary pre-commit close and execution exceptions produce ordinary node failure.

`reconfigure` has only strict `set_agent_model_route`, `set_model_failover`, and host/port `set_server_setting` variants.
Every successful replacement reports `applied:true, requires_restart:true`; candidate structural compilation is discarded and the current workflows, installed agent bindings, tools, MCP manager, and listener remain unchanged until restart.
Role routing, runtime timeout/continuous-improvement mutation, and MCP add/edit/remove actions do not exist.
Old YAML needs deliberate stopped current-input reconciliation; incompatible role sessions, record rows and lifecycle results need the separately authorized reset/external-migration decision before a matching-release start. No runtime translation.

## Project Oversight

Oversight is an independently scheduled selected global participant. It observes
and advises through the shared designated-recipient notification contract; it is
neither an alternative dispatcher nor a project mutation/review authority.

### Identity, authority, and configuration

Each project has one independently configured global Oversight agent with its own identity, prompt, conversation, model route, check lifecycle, tools, output limits, and model-aware context budget.
It is distinct from the operator-driven Analyst and the sole-dispatcher Supervisor; its checks may coexist with both, subject to ordinary provider capacity.
Strategy, acceptance and corrective action remain with the configured workflow participants, who may reasonably disagree with advice.
Oversight uses the ordinary named-agent catalog, explicit route and configured failover, invocation/capability admission, and conversation-history contracts, with no root-Planner model inheritance or special provider system.
The required strict configuration is `oversight:{enabled,agent,interval_seconds}` even when disabled. New-project defaults select global `oversight`, enable it, and use `7200` seconds. The selected agent must differ from Analyst, be global, disable skills and child creation, declare no record writes, use a resolvable route, and select only the observation inventory below. Invalid references, intervals, prompt closure, tools, or capabilities fail startup rather than falling back or silently disabling checks.
Existing projects adopt or disable it only through deliberate complete configuration and prompt work; configuration is epoch-frozen, with no automatic discovery, upgrade, compatibility default, missing-field normalization, or live toggle. Deployment applicability must still be established for every other retained durable-format cutover.

### Schedule and lifecycle

A check is eligible only while Oversight is enabled and authoritative project runtime status is exactly `running`; a live server or any other status is insufficient.
The first check waits one full continuous eligible interval, and losing eligibility discards that wait. Each later check waits another full interval after the previous check, including continuations, compaction, and settlement, safely settles.
Intervals use server monotonic time. Host sleep can pause this wait, depending on the platform clock; there is no wall-clock check deadline or wake-triggered catch-up.
At most one check is in flight. There is no persistent timer, backlog, catch-up, burst, scheduling SLA, or server-triggered Run.
A check may run alongside normal card work and Analyst activity, but ordinary provider limits may delay it.
Leaving `running`, including pausing, completion, shutdown, or effective disablement, disarms the wait and requests cancellation.
Resume or a new Run begins a fresh full interval only after prior ownership settles, with no missed or pending check accumulated.

Transient HTTP runtime status (also returned by pause/resume) exposes `remaining_wait_ms`: a finite nonnegative, possibly fractional sample of the armed monotonic deadline minus the observation time, clamped to zero. Without an armed wait it is null, including checking, disabled, ineligible and failed-owner admission. Zero means timer wait elapsed, not observed check entry or success. Status reads neither rearm nor start checks. This is a last observation, not a live countdown or execution-date prediction; attempt/success and service-epoch dates remain actual epoch-local facts. This HTTP diagnostic does not change agent `get_status` results or retained history.

### Cancellation and truthful settlement

Cancellation admits no new investigation read, model call or continuation, notification submission, or urgent interruption request, but bounded truthful settlement of obligations already owned by the check remains required.

- A call not durably recorded and not entered is not fabricated.
- A durably recorded call whose operation has not entered receives its ordinary matching non-executed result.
- Entered work is joined or cancelled only through its existing owner and is never reported as unexecuted.
- A safely known completed result is published exactly once unchanged; an already published result is not duplicated.
- A confirmed notification enqueue remains confirmed and is not retracted, while urgency not yet entered is suppressed after cancellation.

When outcomes are known and every required publication succeeds, ordinary cancellation or safely settled provider, refusal, context, or investigation failure releases check admission with continuable history.
It requires no final model report or immediate retry and does not fail cards or disrupt Analyst; a later check waits the next full interval.
An unknown effect or failed/outcome-unknown required result, evidence, or terminal publication retains the exact fatal owner policy: no follow-up effect, read, inspection, retry, repair, invented settlement, or admission release.
Strict history remains strict; startup reconstructs no check/known outcome. Its
bounded configured-global suffix settlement records uncertainty only, not a check.

### Read-only intervention boundary

Oversight is read-only with respect to project work. Its exact default/maximum inventory is `get_status`, `list_cards`, `get_card`, `get_tree`, `list_card_versions`, `get_card_version`, `diff_card_versions`, `read_record_version`, `read`, `glob`, `grep`, `read_runtime_events`, `read_runtime_errors`, `list_processes_tool`, `list_agent_sessions`, `read_agent_session`, and `queue_notification`; custom selected Oversight agents may use subsets. Agent, process, runtime-event, runtime-error, card, record, search, and file collections use the ordinary stateless byte-bounded response packing contracts. Its sole project-affecting operation is a shared notification contract bound to the Oversight-specific effect port: compiled capability, exact active-check cancellation signal, current running admission, and planning eligibility are checked by that owner rather than inferred from agent-name spelling or borrowed Analyst/runtime authority. Analyst uses its distinct audited notification authority without paused/stopped intervention readiness; no card agent has the public notification tool. Analyst non-record write/edit and cancel likewise require no intervention readiness; create, reopen, delete, reconfigure, and record mutation retain their operation-specific readiness admission. Oversight gains no file-mutation or cancellation authority.
It cannot edit source, records, briefs, configuration, prompts, or policy; mutate, activate, reopen, cancel, or delete cards; run shell, build, test, process-kill, or effectful MCP operations; control project or model lifecycle; approve work; or obtain those effects through a broad tool.
Ordinary publication of its own conversation, provider evidence, and notification result remains allowed.
It normally selects the nearest responsible planning scope, uses root for strategic or cross-scope concerns, and never broadcasts.
This is workflow role discipline that simplifies ordinary work and preserves role separation, not containment of a malicious root-capable agent.

### Proportionate observation

Each scheduled check calls for bounded observation through the available tools **before either advising or concluding that advice would not help**. The judgment needs relevant evidence of current progress obtained and inspected during that check. Prior checks and compacted summaries can guide investigation and comparison but cannot supply the current observation. An attempted read, a result showing only an old version or a running flag alone is insufficient. A fresh read showing unchanged work is evidence within its scope, not proof that nothing happened.

Observation draws as needed on objectives, linked work, records, conversations, process evidence and source, distinguishing facts from interpretations and uncertainty. When available, the current owner's objective and accepted plan or requirements anchor the comparison; proposals and commentary are not themselves accepted direction. Inspected earlier and current evidence can show movement toward integrated delivery, a bounded remainder and a meaningful completion or handoff boundary, across checks or within available history during one check; another check is not a prerequisite. Local progress is positive evidence, but patches, tests, microtasks or honest incomplete labels alone do not establish that the remainder has shrunk.

When a final response is possible, it reports observations, limits and actual outcomes. If no proportionate alternative resolves a failed, unavailable or inconclusive read, the response explains what prevented assessment. The gap alone warrants neither a notice, an all-clear nor a finding of stalled work. A supported no-intervention response explains why advice would add nothing within the observed scope; it does not certify the project. Either response can settle as `succeeded`. This outcome does not enforce or certify inspection.
Relevant evidence includes a running card accumulating retry or repair executions over a sustained window without substantive delivery, growing prerequisites or disconnected patches and passing checks leaving required integration unresolved, cycles sustaining unnecessary machinery, or repeated unresolved findings directed at a terminal implementation owner that cannot consume or act on them. Successful readiness-only paraphrases without new evidence or decisions may indicate a missing current-node handoff, but must be distinguished from useful work resolving real obligations or actual refusals. Mere status versions, repeated old revision citations and repeated defect restatement establish neither convergence nor futility.
Reads are non-atomic observations and never authorize a later write; missing, partial, stale, conflicting or failed evidence does not establish an absent baseline or prove absence of progress. Necessary defect discovery and repair, correctness or release gates, research narrowing uncertainty and real refusal or dependency constraints must be distinguished from optional qualification or scope expansion displacing the milestone. Healthy slow work, truthful red cycles and ordinary deep review remain legitimate; accepted requirements cannot be weakened, and [refusal recovery](#provider-refusal-and-replacement) remains with the profile's responsible parent under existing safety and admission limits. Elapsed time, ordinal magnitude, call volume, difficulty or a red test alone establish no futility. An unchanged remainder calls for consideration, not automatic advice.

The bundled roles weigh what became usable, verified or integrated and which risks or dependencies were resolved. Can the current approach deliver the rest of the next milestone at reasonable cost? This is part of ordinary inspection, not a separate audit:

- **Stuck:** Which dependency or decision would let execution resume?
- **Inefficient:** Even with real gains, could a smaller executable step, delegation or reuse of applicable evidence avoid unnecessary work while preserving required checks?
- **Misdirected:** Even at speed, which accepted priority or criterion is the work missing?

In Lean, even a unanimously accepted prerequisite can prevent the first
operation that would establish it. Oversight checks whether the team can
return tactics to the implementer or correct the design through fresh review.
An equivalent correction underway can make advice redundant without proving
recovery. Evidence of execution starts with an actual operation; a candidate,
its verification and delivery are separate observations.

One material, actionable observation can justify strategic advice even without a baseline. Only `classic-git` requires a concrete recurring gap and useful next decision for a purely local, non-strategic finding. The comparison is between the proposed remedy and the response already evidenced. Revising a release plan to address a valid objection may still leave every local tactic awaiting a project decision. Delegating those choices within approved constraints is distinct advice; if an equivalent correction is credibly underway, another notice adds nothing.

When warranted and admitted, Oversight sends one concise `queue_notification` to the nearest responsible eligible nonterminal planning card for a scoped remedy or eligible `project` for project strategy or cross-goal decisions. The recipient is Manager in Lean and Planner in the alternatives, not a leaf implementer. The notice identifies the card, observed window, gains, qualified gap and impact, affected owner, concrete change or decision and an observable sign of recovery. It flags choices reserved to the operator. Advice cannot waive requirements, approvals or independent verification. If the tool or route is unavailable or admission fails, Oversight reports the limitation and needed decision, not a successful intervention or promised operator alert.

`normal` advice does not interrupt descendants and may wait for a recipient opportunity. Oversight chooses `urgent` **instead** only when evidence shows why waiting materially increases harm or waste or loses the opportunity or information value. Non-progress alone is insufficient.

At the next available check, fresh work evidence determines whether the obstacle persists and the expected improvement occurred. Neither enqueue nor interruption proves delivery; consideration or changed tactics alone do not establish recovery. Oversight respects justified disagreement and sound alternatives, corrects disproved advice and does not repeat advice because handling is unseen. Persistent deterioration warrants escalation to the eligible decision owner with new evidence or a materially better alternative. Neither wider scope nor urgency follows automatically. This uses ordinary history, not an intervention ledger, acknowledgment service or delivery guarantee.

### Shared designated-recipient workflow

Generic designated-recipient notification routing is current behavior and a prerequisite for Oversight. Every card type designates a workflow participant and provides defined opportunities for that participant to handle queued context.
Oversight targets additionally require that at least one node of the declared recipient has nonempty compiled child-creation and child-activation types. `get_card` exposes this bounded `workflow` policy projection as `planning_target`, together with recipient, permitted child types, and the current process position when available; it exposes no queue state.
On projects and goals, context waits for the designated Manager in Lean or Planner in the alternatives. A nonrecipient node, including Lean's Planner and either reviewer, must not consume it, skip review, fabricate a result, or jump the workflow graph.
Successful ordinary completion provides the generic handling opportunity through recipient arbitration or a configured nonrecipient-DONE conditional edge.
Current routing reconciles pending context with BLOCKED or failure settlement, cancellation, postclaim denial, and every successful completion route.
It preserves exceptional terminal clearing, notification-empty terminal states, and append-before-remove duplication/loss limits.
It promises neither eventual nor exactly-once delivery and adds no second queue, receipt service, transaction, replay, or recovery protocol.

### Urgent notification ordering

An ancestor notice's immediate-child status is an observation captured when queued, not a claim about status at delivery or consideration. Later ordinary child activation remains discretionary; reopening is appropriate only if the child is DONE or FAILED when considered and ordinary admission permits it. The workflow may decline.

Public `queue_notification` belongs only to configured global Analyst/Oversight. Analyst normal enqueue requires no runtime execution readiness; Oversight retains its exact active-check, running-runtime and planning-target admission. Normal enqueue does not Pause, Resume, or Run. Claimed target winners and terminal targets reject. Urgency is call-local and justified when ongoing harm, avoidable waste, or loss of information value makes waiting materially worse. The original target note is appended first. For urgent context, the Supervisor follows exact committed parent links, skips DONE, FAILED, CANCELLED, and BLOCKED **only as synthesized ancestor recipients**, and appends notices bottom-up through the nearest eligible real running owner. A notice identifies the original descendant and the recipient's immediate child on the path, including across skipped intermediates. Direct BLOCKED targets remain notification-capable; a parent may activate an actionable BLOCKED direct child without reopening. A willing parent may instead reopen a DONE/FAILED immediate child and activate it ordinarily, or decline. No skipped child receives later automatic backfill, no grandchild is directly dispatched, and no model compliance or target delivery is guaranteed.

With an eligible active boundary, after known appends the Supervisor synchronously claims the exact open owner scope before cancellation. It stops the competing/targeted owned suffix leaf-to-root, settles matching child tool results, and joins the boundary's old node. That boundary activation stays running; its synchronous derived interruption event installs a guarded recipient node, which executes only after settlement. The recipient uses its configured STOPPED recovery prompt and ordinary workflow tools. Stopped targets and bystanders later enter their same recipient-first STOPPED route only if a parent elects ordinary activation. For an urgent project target, the entire chain including the old root stops; after all joins the old owner retires and exactly one STOPPED root replacement starts within the same admitted run, without a public Run, gate reset, parent lease or overlapping root processor. The new root recipient consumes the original note.

With no eligible real running ancestor, even if inactive ancestors can accept notices, urgency only queues selected notes through project and creates no owner or automatic Run. An ineligible project receives no note. Explicit Run permits later execution but cannot by itself reopen terminal ancestors or guarantee delivery. Pause already owning admission suppresses interruption but preserves confirmed enqueues; Pause after claim gates the new recipient or replacement until explicit Resume. Stop/close takeover prevents further urgent publication or launch. Retained historical pending receipts confirm only the original recorded enqueue, never completed interruption or delivery. External completion returns `interrupted` with exact completed stopped IDs (possibly empty), or `suppressed` with reason and completed prefix; normal is `not_requested`, queue-only urgent is `not_applicable`. All confirmed forms include card/notification identity. Enqueue and interruption do not prove delivery, action, effect rollback, or guaranteed eventual attention. Publication uncertainty is fatal with no follow-up.

### Privacy and failure containment

Pending queue state stays private. Authenticated views retain the sender body/result
evidence and context actually appended to the recipient conversation as ordinary
inspectable transcript facts; they prove neither queue membership, receipt,
model consideration, nor action. There is no queue browser, count/body projection,
delivery inference, or separate report store. File, history and fatal-publication
policies still apply.
Expected provider, refusal, context-admission, and investigation failures settle as process-local `failed` attempts and allow a later full interval. Publication uncertainty enters the existing nonreturning publication-fatal boundary. Other impossible owner/protocol, malformed-data, or required-settlement failures synchronously close application admission, run bounded existing cleanup, emit only a fixed safe Oversight owner-failure diagnostic plus safe shutdown warnings, and exit 1. No poisoned-health latch, report store, schedule persistence, retry queue, or feature-specific recovery exists.
