# Prompt handling

To find out why a Planner received particular instructions, start with the
loaded workflow, not its conversation. Configuration selects the files.
The current step selects the task. Record reads supply the assignment.

## From selected files to an invocation

```text
selected YAML declarations + exact prompt/fragment files
  → structural compiler → frozen role tokens / rendered process text
  → runtime tool/model binding
  → selected node/global caller prepares role + applicable substitutions + stable blocks
  → each logical primary selects project notices for its session
  → each logical card operation supplies fresh record blocks and conditional rows
  → validated history + retained instructions/facts + prepared blocks
  → provider-specific serialized and admitted request
```

For example, `classic-typed` starts a new project at `plan`. A **host** is
the template selected for a job, here the `planner` role or the
`specialized-plan` task. A **fragment** is a named piece of text a host
includes directly. A project-specific guidance fragment can therefore
change the Planner's method without replacing the entire role.

1. `compileProjectWorkflows` [looks up each file](#exact-prompt-references-and-lookup)
   and checks its [host contract](#compiler-and-host-contract). It freezes
   role tokens and renders ordinary process text.
2. `AgentExecutor` prepares the role using `createPromptTemplateRegistry`,
   including the result contract for `plan`. The node supplies the project
   task, not the shared goal task. Root Run has no parent direction.
3. Each logical model operation gets the current accepted `brief.md`.
   A continuation can therefore see a changed assignment without changing
   the role. The projector orders context; the adapter serializes it.
4. If the Planner submits `admit_review`, `NodeExecution` checks acceptance.
   An accepted transition gives the Reviewer a [handoff](#author-at-the-effective-owner)
   and its own task, not a continuation of the Planner's instructions.

`AnalystSession` and `OversightSession` prepare global operations instead.
Actions and advisory postcommit hooks have no prompt, model attempt or
synthetic conversation. Neither a Markdown link nor repository development
instructions such as `AGENTS.md` automatically enter runtime context.

### Context owners and lifetimes

Use this table to distinguish what repeats, what refreshes and what can be
lost. For a particular run compare [prepared and current instructions](#prepared-current-and-historical-instructions)
before deciding whether an [installed change](#loaded-configuration-and-installed-adoption)
is needed.

| Context | Selection / lifetime | Meaning |
| --- | --- | --- |
| Role, node outcome contract where applicable, ordered tools | Compiled/bound agent; prepared for the selected node or global operation | Reusable method and permitted surface; not init-only memory. |
| Card orientation and full current-node text | Actual compiled node; stable through its continuations | `{cardId,cardType,title}` and today's task, not a frozen brief. |
| Parent direction | Exact Supervisor parent relationship; entire child activation | Advisory bytes with trusted invocation provenance; never transitive to grandchildren. |
| Accepted bootstrap and record inputs | Synchronous supplier at each newly armed logical primary operation | Same-read requirements snapshot, retained unchanged through that operation's maintenance/retries. |
| Conditional record prompt | Supplier compares actual prior conversation selection knowledge | Ordinary rendered occurrence with declaration-owned retention. Eligible primary copies may refer to a visible write; current accepted data can be supplied without another occurrence. |
| Entry, edge, correction, notification and recovery transition context | Actual producer occurrence at its existing conversation position | Attributed context or task delta; not current-node selection authority. |
| Explicit `show_once` units | Full render at preparation or settlement; each durable occurrence keeps its own marks | Only complete marked copies in the same scope of one request share text. No delivery memory or retention guarantee. |
| Runtime interruption notice (`model_recovered`) | Latest in the session until superseded; projected before retained instructions and ordinary suffix rows | Historical warning about uncertain effects, not a recovery assignment. |
| Selected typed inputs / action handoff | Actual accepted edge or entry into an agent | Quoted selected data, summary, invocation detail and immutable accepted-record links; not instructions or tool authority. |
| Latest record observations | Internal source-order fold of actual observations and retained suffix | Preparation, strict successor validation and audit bookkeeping, not an automatic primary/summarizer ledger or body recall, acceptance or later write authority. |
| Global ingress | Analyst/Oversight owner | No automatic card/bootstrap/parent feed; confirmed restart is model-free. |

## Exact prompt references and lookup

The override root is `.saivage/config/prompts`. Bundled source trees belong to
`src/config/system-templates/<name>/prompts/`; packaged copies live under the same
per-template path in `dist/src/`. Each root has this shape:

```text
agents/{_shared|<card-type>}/<reference>.md
process/{_shared|<card-type>}/<reference>.md
fragments/{_shared|<card-type>}/<fragment-id>.md
```

An explicit compile root selects the bundle. Otherwise native Git uses
`classic-git` and non-native uses `lean`, regardless of template provenance.
An omitted type map always selects Lean, independently of this lookup.
For every card-scoped host or direct include, lookup is exactly:

1. project card-specific;
2. project shared;
3. bundled card-specific;
4. bundled shared.

Global Analyst and Oversight hosts use only project shared, then bundled shared.
The discriminated host, not a card name comparison, selects the policy: a card type
named `global` remains ordinary card scope. Only exact `ENOENT` advances. Empty,
whitespace-only, invalid UTF-8, directory, unreadable or malformed selected files
fail compilation. There is no directory enumeration or invalid-override fallback.

`agents.<name>.prompt` is `{reference,compactable?}`. The reference names a file;
the agent name names a configured participant/session. Two agents selecting one
reference share applicable overrides. Independent content needs independent
references. An independently named agent selecting `planner` receives that host's
includes; a custom `project-planner` reference receives only includes it contains.

Within workflow input format 7, agent-node `execution` contains `agent`, static `prompt`
and durable `correction_prompt`. Action execution has neither. Process references
remain on declarations; the compiled workflow's `processPrompts` map owns bodies.
There is no runtime workflow-family lookup or prompt manifest.

## Compiler and host contract

::: v-pre

`src/utils/prompt-api.ts` is the single tokenizer/compiler. It accepts literals,
`{{value}}` placeholders and direct `{{>fragment-id}}` includes. It expands each
include independently using the host scope, rejects nested includes, validates the
complete token stream once and freezes it. Repeated direct includes are allowed;
arguments, arbitrary paths, recursion, conditions and inheritance are not.

| Host | Allowed values / required counts after expansion |
| --- | --- |
| Global agent | `vocabularySnippet` |
| Workflow agent | Exactly one `contractDescription` |
| Process | `cardType` |
| Record context | `cardType`; exactly one `recordSelection` (single-line text, not JSON); at most one body slot total (`recordContent` or `recordDataOrWrite`) |
| Record initializer | `cardType`, `cardId`, `cardTitle`, `nodeId`, `recordName` |

Unknown/inapplicable values fail. Role/process hosts do not accept `toolList`,
`projectContext`, `cardId`, `cardTitle` or `cardBrief`: those facts arrive through
typed context/tools, not textual template shortcuts. Initializer card values render
stored data only. Inserted values are opaque and never retokenized.

`{{recordContent}}` supplies a JSON string or null. Use it where the surrounding
text requires a value. `{{recordDataOrWrite}}` owns the entire labelled field,
including the ordinary value's label, so it can instead identify a visible write
in a primary request. It is not a JSON value slot.

For example, a workflow role contains `{{contractDescription}}` exactly once,
directly or through a fragment. A shared role can include:

```text
{{>project-guidance-common}}

{{>project-guidance-planner}}
```

The same shared host on a `project` card can select
`fragments/project/project-guidance-common.md` ahead of its shared counterpart.
That specialized fragment replaces, not appends to, the shared file. Globals
cannot select card-specific fragments. Putting a document link or a file in
`_shared` makes neither automatic model context.

:::

Structural validation does not certify natural-language coherence. Generated node
result and actual tool schemas remain authoritative; custom prose must be reviewed
for stale task, authority or result advice. For both ordinary and Git-correction
nodes, `{{contractDescription}}` names the two required `emit_result` fields,
`outcome` and `summary`. It shares the tool's `summary` field description:
the runtime trims leading and trailing whitespace, then requires a nonempty
string of at most 2,000 UTF-16 code units. Custom prose cannot change this rule.

### Native Git hosts

The `classic-git` tree is standalone. When native Git is
on, every card role must include `native-source` and every global role
`native-global`. Omitting the include fails compilation. Ordinary override
rules still apply; presence doesn't certify what the fragment says.

All types use the real Executor for `git-rebase-correction`. Its task
distinguishes original history from private work and partial snapshots,
including on reentry and urgent continuation. `source_ready` asks for
verification and continuation, not product DONE. Normal rejected-result
feedback applies. Neither optional `git-correction.md` diagnostics nor
compacted internal observations confer source authority.

### Show-once text

No shipped prompt or tool opts in. This is a way to share **wording**, not
events. It is suitable only when a later copy adds no new instruction by its
position or repetition. A fresh task, authorization, failure detail or warning
whose repetition matters needs its own text.

::: v-pre

The exact token `{{show_once}}` at character zero of a selected model host
marks its entire expanded render. At character zero of a directly included
fragment it marks each expansion separately. Only the token disappears; a
following newline belongs to the unit. The compiler keeps token intervals
apart from placeholder keys and computes positions during substitution.
Misplaced or repeated directives, empty marked files, overlapping host and
fragment marks, nested includes and marks in record initializers (including
their fragments) fail compilation. A marked fragment cannot contain
`contractDescription` or a record selection or body slot. A role marked
as a whole always survives, including its generated contract. A whole record host binds
the selection and data together.

For example, with exact fragment text `{{show_once}}A; ` (including the final
space), the process host `{{>tag}}B; {{>tag}}C` using that fragment as `tag` renders
`A; B; A; C`. The primary copy is `A; B; C`. With the space **outside** the
fragment, removing the second `A;` would leave both surrounding spaces.
Check the residual text at the beginning, middle and end: separators, labels
and grammar must still work without the unit. A value containing the literal
`{{show_once}}` is not a directive. Neither substitutions nor stored text
are parsed again.

:::

Comparison uses exact final text, not file identity, a substring or a
normalized spelling. In one scope, marked `A`, `B`, `A` gives `A`, `B`;
an unmarked `A` always stays and cannot stand in for a marked one. The role,
prepared context, historical workflow instructions, other runtime prose by
role and guidance from each tool name are separate. Thus two configured
corrections can share a passage across repair and ordinary workflow rows,
while both failure reports remain. A tool returning `A` cannot suppress an
instruction. Only trusted producer text in optional `guidance` can be marked
on a result, never required errors, process output, external blocks or data.

If compaction covers the first `A`, the next surviving marked `A` appears
in place unless another selected copy, such as a protected instruction,
precedes it. A summary quoting `A` does not count. With no surviving copy,
nothing restores it. Each refine request starts afresh too: read-only
orientation cannot supply historical text, and a partial range cannot replace
a complete part. Labels for small repeats can cost more than the text.

### Declaration-owned retention

Static role/node declarations accept `compactable` (default true) but no key.
That flag does not change their prepared delivery or manufacture durable context.
Durable entry, edge, pending-notification, correction and record-prompt declarations
own these policies:

| Declaration | Successful compaction treatment |
| --- | --- |
| omitted/true `compactable` | Ordinary summary material; `compaction_key` forbidden. |
| false, no key | Retain every actual occurrence. |
| false, exact nonempty key | Retain the newest occurrence; older occurrence becomes summary material. |

Under `card_types.*.workflow` format 7, keys preserve the exact parsed YAML string: `${POLICY_KEY}` and embedded
substitutions remain literal with present or absent environment variables. Case,
Unicode and whitespace are unchanged; empty keys fail, whitespace-only keys remain
nonempty. This applies to entries, correction and record prompts, direct routes,
conditional cases/defaults and their pending alternatives.

The separate `git_workflow.correction.correction_prompt.compaction_key`
expands before validation, even in quotes. `${NAME}` can change identity;
a missing variable substitutes an empty string (warning on successful load,
rejection for a wholly empty key). Use a stable nonsecret key without
substitutions, only with `compactable: false`. See the
[loading exception](../reference/configuration.md#owners-and-selected-input).

The compiler freezes keys separately from prompt bodies. Host/fragment selection
and placeholder rendering do not transform them; execution and record delivery
copy them into durable context policy. History and compaction compare the actual
stored strings, never consult environment or reconstruct authored source spelling.
An old expanded key and a new literal key remain independent; only a later equal
key supersedes its predecessor, while anonymous occurrences stay independent.
Two sites may share a file but choose different
policies. Shared fragments do not set retention. Protection, observation facts and
structural prepared evidence are independent; no feeding/retention rule changes.

Declaration excerpt (other required agents, routes, records, entries and edges
omitted; not a complete configuration):

```yaml
agents:
  executor:
    prompt: { reference: executor, compactable: false }
card_types:
  code:
    workflow:
      format_version: 7
      entries:
        STOPPED:
          node: red
          prompt: { reference: stopped-recovery }
      nodes:
        red:
          execution:
            kind: agent
            agent: executor
            prompt: { reference: code-red, compactable: false }
            correction_prompt:
              reference: correct-execution-result
              compactable: false
              compaction_key: execution.correction
```

## Runtime preparation and record observations

`AgentExecutor` reads the selected full node text before record/session effects.
Preparation composes stable blocks, an optional project notice block and
per-operation record blocks without another retained combined array. The role/generated contract,
ordered tools, card orientation, node and parent blocks remain stable over that
node's continuations. Each newly armed initial, tool or corrective operation first
checks its captured invocation lease in the deferred raw callback, then reads
current conversation knowledge and invokes the synchronous node-bound supplier.

### Parent direction and notifications

`activate_card` requires nonblank `instructions`. Supervisor preserves the
exact text and parent card, session, source input, tool call and tool name.
Joining the same lease cannot change them. Primary and summary preparation
both receive this advisory block for the activation. It cannot change the
brief, workflow or permissions. A grandchild gets only its immediate
parent's direction.

A delivered notification instead quotes its exact body as ordinary user
context. The label identifies the queue, not the author. Placement and
quoted claims don't confer operator authority. No `instruction_origin` or
compaction protection applies; a summary may lose the notice and reentry
doesn't guarantee replay. A `pending_notifications` rejection of `emit_result`
establishes pending context at the decision, not at submission or now.

### Project notices in prepared context

Unlike a queued notification, a [project notice](../spec/system-specification.md#project-notices)
is request context, not a conversation message. `projectNoticeBlock` frames
dated operator broadcasts and confirmed past work deletions as quoted JSON
data in one `user` block. Filenames are untrusted examples, not evidence of
current absence. The block grants no authority and changes no installed
instructions, templates or bindings. No prompt refresh is needed.

The `activation_local` block uses `retain`, `primary_and_summarizer` and
evidence kind `none`. It counts toward admission and stays fixed through
compaction, recovery, waits and retries. The summarizer receives notices
as orientation, not as historical source rows. Each new logical primary can replace the batch;
otherwise continuations keep it for that node, submission or check. Fresh
entry starts empty. No protected prompt, transcript row, compaction fact
or guarantee of later recall follows from presentation.

### Same-read record supplier

`bootstrap-context.ts` reads each distinct record in the union of bootstrap and
declared `record_prompts` once. The full current accepted bootstrap is mandatory
and supplied on **every** operation outside historical compaction. Required
absence fails before maintenance/admission/provider work. A descriptor-only
preparation row is added only when latest actual knowledge lacks that exact
selection/full exposure; deduplication never suppresses the actual bootstrap block.

Each ordered record input selects own-card `accepted` or `effective`, required or
optional, and a durable prompt declaration. Duplicate record/view pairs or foreign
records fail compilation. Comparison uses pre-batch
knowledge keyed by card/record/view, not node or prompt site. Unknown/changed
semantic selection fires text; unchanged same-agent re-entry need not. A head-only
change can produce metadata without repeating a body. Historical reads do not
regress current selection knowledge. Fired prompt bytes and needed observations
publish in one ordered envelope with no record reread after comparison.

`recordSelection` gives the view and initial observation or transition from the
prior state, then identifies the selection current at observation and how its
data is supplied. Accepted content has a versioned locator. A draft uses the
latest-effective address and cites any accepted backing separately. Bundled
body hosts place the `recordSelection` preview warning before the fragments.
Custom hosts determine placement by placeholder order, so the warning can
follow the preview. In a body slot, optional absence is JSON
null, distinct from an empty string. A reference-only host omits the body.

Both `classic-typed` and `lean` ship the field form in
`process/_shared/changed-record-with-body.md`. In `classic-typed`, continuing Planner and
Executor `status.md` inputs qualify: the input is compactable, selects
`effective` and matches a nonbootstrap `continue` requirement. Clean Reviewer
`review.md` uses the same host but always renders ordinarily, even with accepted
backing. Protected inputs, bootstrap, accepted-view inputs and records without
a matching requirement likewise get neither substitution nor supplement.

For eligible inputs the supplier freezes the selected host and, when effective
content is accepted, the descriptor and prepared value from that same read,
even on unchanged re-entry. For example, after a write and acceptance, the
next primary request can show the full write once and keep the acceptance
separately at its original position. The reference replaces only the data field
when the visible write proves the exact rendering and the replacement is smaller.
If compaction covers the write alone, the ordinary prompt remains. If both are
covered, a request-only block supplies the still-selected acceptance. A matching
occurrence with only a different head needs just a descriptor refresh. It
points to data by accepted entry UUID and versioned locator, present together
on eligible acceptance lines in both renders. These are citations, not the
projector's equality test. The separate `current-bootstrap:*` system and
`current-accepted:*` user blocks retain their JSON descriptors. Refine uses
ordinary `workflow:record` sources, not primary write shortcuts or supplements.
An intervening draft does not revive old accepted data, but older visible pairs can still
qualify on their own evidence.

An unmarked occurrence never inherits marks from a newly selected host.
For marked fragments, substitution also needs the same stored spans on the
ordinary render and identical marked pieces in order on the alternate render.
Only the latter's own offsets apply. Otherwise the ordinary row remains.
A whole marked record never becomes a write reference; only an identical
marked record with the same selection and provenance can supply its text.

Bodies up to 32768 raw UTF-8 bytes use ordinary exact JSON encoding. Larger bodies
pass through complete supplier JSON encoding,
scalar-safe display cuts (up to 8192 UTF-8 bytes per end), disclosure/latest-current
pointer, then fresh JSON quoting of the entire preview. This is
`exposure:{kind:'excerpt'}`: not full source, a contiguous slice or a final injection
limit. Omission counts describe intermediate display bytes, not raw source offsets.
Fragments must not be decoded as a record. A versionless pointer reads latest
effective content, possibly a draft, not omitted historical bytes. Omitted
requirements remain binding; the separate accepted bootstrap stays complete.

Typed observations preserve source selection, exposure and coordinates separately
from actual text. Current metadata/slice/full reads and known mutations can advance
knowledge without preserving bodies. Under the strict conversation contract, compacted facts retain the
newest descriptor per key in surviving occurrence order (A1,B1,A2 becomes B1,A2),
not revision/time or first-key insertion order. Source hashes/head revisions identify
source, not transformed display bytes. Facts confer neither body recall nor write
authority. Shell accepted content is quoted record evidence with factual
`content_author`, not an agent verdict; baseline/draft author is null. External
authorship attributes credential use, not a verified person/model.

**Adoption and rollback.** Check the selected host and fragments, not just
the profile or filename. Packaging does not rewrite materialized overrides.
Even unchanged hosts use the new selection text on future renders. Wording
alone does not fire a prompt. A retained JSON-style occurrence stays as recorded;
if the ordinary render differs, it cannot become a write reference or establish
visibility. Without another match, an eligible current acceptance then needs
its own data block alongside the old text until that text leaves the suffix.
The extra text can push a request over budget on upgrade or rollback.

An older `recordContent` or reference-only host opts out of primary write
references and supplements even for prior occurrences; missing files can
select a changed bundled default. Selecting the
field permits comparison with exactly equivalent earlier renders, not rewriting
different text. Reconcile selected prompts deliberately with a matching server
and web build, not by re-initializing. Workflow YAML is unchanged. Stored record
and conversation bytes, meaning, validation, discriminators and durable references
are unchanged; no migration is needed. To revert the selection wording, restore
code, tests and docs together and rebuild. Reverting the field slot itself also
requires the matching host and schema. A materialized new slot needs separately authorized
prompt reconciliation before using an older compiler. Reverting does not roll
back transcripts or undo past effects.

### Entry data and record initialization

An accepted agent handoff starts with one compact JSON object in ordinary user
text. The source node, accepted outcome and framework-selected record URLs
precede the previous agent's summary. Even a multiline list of citations stays
inside the summary string. Only the URL array identifies the versions selected
for this result. An accepted action instead supplies a quoted observation with
the node, operation, contract version, outcome, summary, execution detail link
and accepted records. A receipt is never acceptance.

The runtime appends the observation or agent handoff once per transition to the
destination session, before any separate edge prompt. That is one history entry,
not one transmission. Later requests can include it until compaction covers it;
the summary need not preserve its exact wording or URLs.

Selected typed inputs append once as compactable quoted user data after actual
entry/recovery/predecessor facts and optional prompt. Compiled selection governs
which typed values appear; their field names do not trigger masking. Empty inputs add no row;
compaction does not reappend them. Fresh entry resolves fresh inputs, not prior
action logs.

Record initialization is separate: explicit node `initialize_records` and exact
head absence trigger lazy rendering of
`initialization:{format_version:1,template}`. The initializer host permits only the
values above and direct fragments; `${NAME}` remains literal in that exact field.
It publishes current-only baseline0, not instructions or authored acceptance.
Existing heads, even empty-after-discard, suppress rendering. Clean opens baseline
as draft0/target1 or opens an empty next draft with accepted backing; it does not
rerender. Baseline/draft0/empty drafts cannot satisfy acceptance. Current
observations retain version/target/backing after compaction, never today's template
or omitted body. [Record evidence](../runbook/evidence.md#baseline0-drafts-and-accepted-documents)
and the [configuration guide](../guides/configuration.md) own examples and use.

## Composition, compaction and evidence

| Request | What orients it | What history contributes |
| --- | --- | --- |
| Primary card operation | Role with generated result contract, separately bound tools, card identity, full node, any parent direction, optional project notices and current accepted bootstrap | Restart warning and summary when applicable, latest recovery and refusal notices, protected instructions and uncovered conversation |
| Summary refinement | Its own instructions, read-only card, node, direction and bootstrap blocks, any prepared project notices and protected instructions; no primary role, generated contract or tools | Inherited summary and newly covered source ranges, not primary-only substitutions |

This is why the node describes the task even when the role already
explains the method. A later primary request still gets both after
compaction. A new node prepares its own pair.

### Primary message order

The projector shares row selection between primary requests and refine increments.
`composeContextProjection` emits primary messages directly: prepared dynamic blocks first,
any current accepted-record supplements and the conditional covered direct
refusal receipt, then one system provenance boundary when non-dynamic context
exists, the latest restart warning when applicable, accumulated-summary
context with exact source segment/cutoff, newest recovery/refusal facts, retained
instructions and uncovered suffix. Latest record observations remain internal
bookkeeping, not a generated ledger in primary composition, summarizer orientation
or covered source. Normal summarization aims to carry useful conclusions forward,
but each replacement can lose detail without changing earlier segments. Needed
detail or current evidence can be explicitly reread with existing tools, without a
per-record prose inventory or mandatory reread ceremony. Explicitly requested
observation-inspection data remains tool content. Record prompt selections stay
in place even when a primary copy refers to a visible write. Internal facts remain
strict and available for preparation and operator audit; they do not reconstruct
omitted bodies or grant freshness, acceptance or write authority. Summary coordinates
delimit a historical prefix, not all origins or a cutoff date. Later continuation
may supersede old status/authorization claims; still-applicable requirements and
one-time accepted handoff obligations do not expire. Summary/replay grants no
approval. Uncovered tool/private bundles remain atomic and visible according to
their policy until successful compaction covers a strict source prefix or
an explicit child conversation restart leaves the old segment behind.
Restart clears record observations; current record feeds can recur even
without a change to the selection.

Suppose activation A is interrupted, B completes normally and C starts in the
same card session. C still sees A's warning, even after a summary covering B.
Its position does not date the interruption: activation markers are omitted,
and the projector moves even an uncovered warning ahead of ordinary messages.
Refine receives the warning as historical source when newly covered, not as a
task to investigate. An unchanged inherited notice is not sent again on each fold.

Suppose A was delivering two reviewed changes to one checkout. Neither B's
completion alone nor the warning tells C what landed. Evidence from B or an
authorized read of that same checkout may establish that the first change is
present and the second is missing. With writer settlement and current authority
established, only the second may still need delivery. C need not attribute the
first change to A. The warning grants no authority and calls for no replay.
If a later interruption supersedes A's inherited notice, refine identifies A
as historical source, not a new task or proof that its effects remain unknown.
Uncertain Saivage-owned durable publication is instead fatal before any
follow-up in the affected process, including inspection, reporting or cleanup.

The projector uses request-only copies for primary `resolve_workspace_url` calls
and projects resolver arguments separately for refine. Both paths check settled
tool policy against the original call and result.
Primary copies of successful current process results may omit done+complete
stream URLs after strict acceptance. Independent guidance suppression applies
to that same copy, with serialization and hash updated for changed bytes.
Summarizer source keeps canonical URL-bearing rows. Responses private/visible pairs
are validated before protocol projection; covered private bytes are not summary
prose. Images materialize descriptor-selected source-session PNGs, never today's
workspace file. Chat, Responses and Codex map the same ordered composition; adapters
add no context-selection or authority rule.

### Summary sources and correction

`appendRefineSources` adds only newly covered row content or evidence to the
current increment. Eligible record prompts contribute ordinary source text,
never a primary write reference. Supplements are neither source nor summary
orientation. The refine accumulator alone supplies inherited history
when available and adds a superseded inherited recovery or refusal notice once
as historical source before its replacement. Summary requests keep the
frozen prepared blocks and protected instructions separate from inherited
history and labeled new source ranges. Guidance prioritizes final applicable decisions, known
effects, uncertainty, ownership and useful anchors; it distinguishes proposals,
drafts and accepted work. A successful last newline-separated command does not
establish earlier command success.

A workflow correction can produce two user messages with different origins.
The configured direction appears in ordinary refine source as `workflow:repair`
when delivered as `model_repair`, or `workflow:text` when delivered as `text`.
The latter label alone does not identify a correction. The separate validation
report and remaining count stay `message:direct`, even next to the direction.
Likewise, `workflow:record` identifies the configured prompt surrounding record
data, not who wrote the data, whether it was accepted or what it authorizes.

On both ordinary and corrective folds, each split range retains its own source
label without supplying unseen text. A `workflow:text` `show_once` part can refer to an
equal, complete `show_once` part from an earlier `workflow:repair` in the same
request. Only the wording is shared; the later occurrence keeps its own ID,
role and kind. A previous request cannot supply the reference.

Ordinary condensation, a cutoff or a split range alone establishes neither a gap
nor a complete account. When the history identifies a consequential omission,
normal and corrective requests ask for its scope and remaining uncertainty to
stay clear even in paraphrase. For example, a later passing check establishes
its own result, not what happened or was authorized in the missing account.
A replacement can still pass validation without mentioning the gap.

The one optional correction changes only the opening paragraph of the refine
instruction. It explains why the fold needs a complete replacement, not an event
to include in the history. For example, a missing answer calls for nonblank
prose, whereas a blocked next source range calls for more room. The shared body,
prepared orientation, inherited history from before the fold and labeled ranges
stay the same. On both passes, partitioned inputs include part and repeat
interpretation; a repeat identifies earlier wording in that request, never
the earlier event or its effects. Neither the rejected answer nor provider error details become
source material. Later ordinary folds use the ordinary opening again.

The normal and corrective targets of 12,000 and 6,000 UTF-8 bytes respectively
are guidance, not prose-validity ceilings. Exact protections/facts/continuation survive;
eligible declared omission can lose inherited prose and days of narrative. No fit,
semantic fidelity, recall or model-compliance guarantee follows. See
[provider context](./system-architecture.md#provider-context-and-compaction) and
[capacity diagnosis](../runbook/diagnosis.md#compaction-and-context-capacity).

### Prepared, current and historical instructions

Each recorded card agent-node entry has a marker with prepared
role/node/card/caller/activation/parent fields; several entries can share a card
activation identity and a configured session. Model-backed Analyst submissions and
Oversight checks instead record prepared role evidence at global ingress.
See [historical instruction evidence](../spec/system-specification.md#historical-instruction-evidence).
Repeated snapshots on disk do not stack old role/node text into model history: this
structural evidence is **not** ordinary context fed back to primary/summary, a
protected instruction occurrence or a snapshot of bootstrap/tool definitions.
Current prepared instructions are supplied separately. Historical evidence is not
carried into compacted genesis: inspect the exact indexed source segment. Existing
positively marked `workflow_prompt` occurrences retain their producer position and
policy; unmarked text is not reclassified by resemblance.

The current-instructions endpoint renders complete bindings from **server-loaded
configuration** and excludes dynamic context, tools and private wire data. It does
not reread edited disk hosts, reproduce a historical request or prove delivery.
Historical views show actual retained strings/coordinates or explicit absence and
outside-tail distinctions, never reconstructed current templates. Prepared text,
recorded images and a serialized request prove neither provider perception nor
model understanding. [Instruction inspection](../runbook/evidence.md#prepared-current-and-historical-instructions)
owns the operator procedure.

The external Analyst MCP service instead supplies concise initialize instructions,
bound tool schemas and a fresh context resource. It does not export the internal
Analyst prompt/conversation or manufacture transcript rows. Client retention is
client-owned; policy authority remains the configured Analyst surface. See
[external clients](../runbook/mcp.md#external-client-to-analyst).

## Author at the effective owner

Consider the [Planner example](#from-selected-files-to-an-invocation) at
the moment it hands the project to review. Where would a change belong?

- **Role:** how to judge whether a child's evidence still applies belongs
  to the Planner across planning, recovery and completion assessment.
- **Node:** what the Reviewer must decide now belongs to the review task.
  That task also orients the summarizer, which doesn't get the role.
- **Handoff:** what the Planner established belongs to this transition.
  The Reviewer receives the summary and an immutable URL for the accepted
  `status.md`, not its body. A citation in the summary isn't another
  framework-selected record. Compaction can later lose the wording.

For changes to model-facing text the repository's
[prompt-authoring workflow](https://github.com/salva/saivage-v3/blob/HEAD/.opencode/skills/saivage-prompt-authoring/SKILL.md)
requires review of the actual composition through continuation, reentry and
compaction, including a separate final check for sufficiency and unnecessary
text. A rendered example doesn't establish model understanding.

| Instruction responsibility | Effective owner |
| --- | --- |
| Reusable method: authority, planning and delegation, evidence assessment, revision and handback | Prepared shared role for the selected agent. Card roles include the current node's generated result contract. |
| Current stage: what to produce, what evidence matters here and how to distinguish exits | Prepared current-node process host. The task also orients the summarizer without the primary role. |
| What the predecessor established and what remains open | Accepted handoff and optional edge prompt, not another copy of the destination task. Framework-selected record URLs are distinct from authored citations. |
| What to correct after rejection | Correction host alongside the runtime diagnostics and shared remaining allowance. |
| Current selected record data | Supplier/record-context host; not indispensable init-only procedure. |
| Parameter/output mechanics | Generated tool/result contract. |

For decisions about the example, see [review readiness](#when-the-planner-requests-review),
[child reuse](#reuse-an-assignment), [correction](#correct-the-assignment-or-the-direction),
[recovery](#recover-without-replaying), [sequencing](#sequence-unfinished-work)
and [Oversight](#what-oversight-can-add). For different graphs compare
[typed handoffs](#typed-handoffs) and [Lean](#lean-context-selection).

### Rejected submissions

In `classic-typed`, a correction addresses the rejected submission without
restarting valid work. The diagnostics do not limit reassessment: new evidence
can change the Planner's decision or the Executor's delivery, checks and status.
On stale review the Reviewer reassesses current evidence and recreates `review.md`,
even if the refreshed navigation cue looks identical. Each role resubmits with
`emit_result` under the current node's contract. Earlier corrections remain history.
Custom or materialized hosts may differ and need deliberate reconciliation of the
selected role and correction host; source edits do not update installed hosts.

### Typed handoffs

An accepted edge need not have an authored prompt. The distinction matters
when tracing [test verification](#test-verification), [architecture review](#architecture-review)
or [research reporting](#research-reporting).

In `classic-typed`, the code
`green / still_red → green` retry and research `explore / evidence_ready → assess`
handoff have no authored edge prompt. Both still receive the JSON handoff.
For example, a retry summary can cite an earlier review even when the URL
array selects only `status.md`. The prepared `code-green` or `research-assess`
node supplies the destination task. In `classic-typed` the Executor role
supplies the reusable method.

#### Test verification

For test
`diagnose / coverage_ready`, `add-coverage / coverage_passing` and
`repair / tests_passing` transitions to `verify`, the retained `test-to-verify`
edge carries focused test evidence, not independent approval. In `classic-typed`
it reports what the prior node established, not that it ran a new command or
that the pass still applies. `test-diagnose` can use reviewed results for
unchanged behavior, tests, fixtures, oracle and criteria even on a new candidate.
It explains the coverage and remaining work in `status.md`. `test-add-coverage`
and `test-repair` still require focused execution.

The `classic-typed` host `test-verify` defines the input for acceptance:
the complete, stable combined candidate on the designated base under the accepted
brief, current criteria and applicable parent direction. Findings and repairs
are assessed together on that candidate, not on an obsolete failing target
with a proposed fix considered separately. Pre-landing review can finish before
landing; approval neither proves nor authorizes landing. An assignment to review
the landed result requires assessing what actually landed, not a private substitute.

The shared Executor prompt governs evidence reuse. The `test-to-verify` handoff
reports a prior focused pass, not proof of fresh execution or independent approval.
`test-verify` uses applicable handoff or earlier evidence by reference and finishes
the affected suite, source/control/caller review, integration checks and other
assigned acceptance work. Its `status.md` explains the conclusions, exact input
and provenance, actual results, reuse and limits. A missing disposable log
alone does not require a rerun; a pointer cannot replace required primary
evidence.

#### Architecture review

In `classic-typed`, component approval leads to `system-review`. Even if
compaction loses the handoff summary, the clean `review.md` draft still
has accepted backing. The system assessment cites that exact component
version and explains its verdict and limits. On a return, the Executor can
follow the citation in the selected system version. Neither record is a
transcript or a reason to guess a version number.

`architecture-notifications-to-draft` explains a single event: pending
context prevented completion after system approval. `architecture-draft`
also applies to initial entry, reentry and revision, so it doesn't assume
that event. The Executor reconciles delivered context and findings in
`status.md`, keeping relevant citations. Even with no changes, readiness
starts another component review before system review.

#### Research reporting

In `classic-typed`, the transition from `assess` to `report` records what
the evidence then supported: `supported`, `refuted` or `bounded_inconclusive`.
`research-report` asks for the current answer. Entry alone doesn't require
more investigation. Material doubts do. If verified new evidence changes
the answer, the report cites both the versioned assessment evidence and the
new evidence, explains the change and identifies what still holds.
`status.md` distinguishes the conclusions and points to the report and final
evidence. An assertion alone doesn't overturn a finding.

The same Executor handles both nodes; self-correction isn't independent
reassessment. There is no research review node. Required independent judgment
remains binding, but `done` on a bounded report doesn't depend on unrelated
downstream acceptance or grant it. Lean and `classic-git` research use one `execute` node.

### Which evidence can carry forward?

Suppose the Planner's handoff cites a passing check on yesterday's candidate.
The relevant question is which inputs the check exercised. An unchanged
fixture can still support one claim while a change in its caller invalidates
another. The Reviewer needs to judge the combination, not the age of the log.

In `classic-typed`, the three shared card roles rely on ordinary OS and tool
contracts from first use. A binding requirement, concrete trust boundary or
evidence of malfunction can warrant investigating a guarantee. For example,
the Executor uses Git object IDs and inspects the actual diff for authorized
Git work, without extra hashes to prove ordinary reads or transfers. A commit
does not identify mutable or untracked inputs, built artifacts or what ran.
Checking an explicitly pinned external archive against its admission digest
serves a different purpose: it establishes the input for reuse.

Reuse follows each check or claim across nodes, activations and candidate
changes. Ordinary evidence must still support the result on matching relevant
inputs and criteria. The Planner directs the responsible immediate child to
the changed work, affected interactions and open criteria on the combined
input; advisory direction cannot amend the accepted brief. The Executor
investigates material doubts and contrary evidence, runs needed focused checks
and completes outstanding mandatory checks, including explicit fresh runs.
The Reviewer requests needed execution through its owner and independently
judges the combined delivery against every assigned criterion, including
broader or exhaustive requirements. Reusing evidence does not confer approval:
neither Executor findings, author checks, child DONE nor an old verdict
supplies a required first or fresh Reviewer decision.

#### Project and goal responsibilities

Each profile combining planning and dispatch prepares its own `agents/_shared/planner.md` for both
project and goal nodes. The project Planner decides ordinary whole-project technical and
architectural approaches, sequencing and tradeoffs, weighing intent, impact,
reversibility, materiality and binding constraints. Material objective or explicit
binding acceptance changes and genuinely external choices remain owner decisions.
The goal Planner makes local decisions within its brief and returns genuine
cross-scope issues with evidence, impact and the needed decision. Both retain
independent work and required acceptance: diagnosis uses available original
evidence and known effects, and an in-scope response can replan, choose an
alternative or delegate correction. A failed tactic, blocked child or locally
absent tool is not by itself a whole-project blocker; actual missing authority,
input, decision or capability that prevents further admissible progress can
justify blocking. The Planner resolves incidental tensions within scope and
considers reasonable alternatives without proving every possible route futile.

In `classic-typed`, status evidence identifies the candidate or release, tests,
fixtures, oracle, scope, results and limits as they bear on the decision, without
requiring every old capture or a reconstructed chronology. The common method is composed with each profile's
actual node, generated result contract and selected tools; these compositions
are not identical. Workspace grants do not make delivery edits, commands,
builds or tests Planner tasks. The Planner investigates through selected readers
and, outside Lean, coordinates through immediate children. Lean assigns
coordination to Manager. The Executor verifies the assigned
work. The Analyst can diagnose and make supported, already-authorized corrections,
not take over delivery or patch the harness.

#### Missing results

With or without a notice, a missing project result proves neither success nor
absence of effects. Applicable evidence may suffice; permitted inspection can
include the affected target. Neither a commit, phase entry, process settlement
nor a partial view alone establishes delivery. The roles preserve failed checks,
attribution limits and remaining uncertainty while crediting verified work.
Only the remaining authorized work needs action, which can include a safe
fresh attempt rather than replay. Interruption alone requires no clone,
new approval or extra review.

Observation grants no ownership, mutation or cleanup. In `classic-git`, the
commissioned checkout, original history and native correction rules still
govern; reading a ref does not authorize adopting it. A possible live writer,
uncertain release, conflicting facts, access denial or non-repeatable effect
can make an action unsafe. That action and dependent claims wait, not all safe
work. Saivage durable publication uncertainty remains fatal before any
follow-up in the affected owner/process, including reporting, inspection,
cleanup and lock or admission release.

### When the Planner requests review

In bundled `classic-typed`, the Planner assesses a child's returned result
against that child's assignment. Applicable evidence, including independent
findings on unchanged inputs, can be enough to continue ordinary planning.
When a material intermediate question still needs an independent answer, the
Planner can seek a focused non-author check on the relevant input and criterion
through the responsible owner's authorized route. If no such route is available
to the Planner, the gap stays open and goes to the responsible owner. A focused
technical finding is evidence, not the Reviewer acceptance required for
reviewed closure.

The Planner selects `admit_review` for a judgment on the whole current project
or goal only when the full accepted brief appears delivered, the subtree appears
eligible for closure, and an applicable independent judgment is still needed.
The runtime's existing DONE gate requires every descendant to be DONE or
CANCELLED; it does not gate `admit_review`. The Planner uses current evidence,
not a separate scan: a known STOPPED descendant, or any other known state
outside DONE and CANCELLED, is a closure gap even if delivery appears complete.
Readiness for judgment is not approval. The Planner records the outstanding
decision in `status.md` and points to it in the result summary. For each child
verdict it relies on, the Planner cites the exact
immutable accepted review URL and identifies the portion it establishes, the
applicable inputs or delivered candidate, and any material limits. The accepted
edge gives the Reviewer the summary and an immutable pointer to the same card's
accepted Planner `status.md`, not the record body. Inventory delivery adds
descendant status and bootstrap pointers separately, not child verdict bodies.
On the goal's notification path back to completion, `handle-notifications`
requires renewed `admit_review` even if the delivered context warrants no change.

For `classic-typed` project review, the shipped `reviewer` agent selects
`project_descendant_delivery: on_demand`. A fixed navigation cue takes the
inventory's place at entry and on stale refresh. The cue and handoff are
compactable history, not permanent memory. The accepted brief is supplied
afresh per logical operation; conditional record prompts may be absent or
excerpted. The private freshness snapshot is not a model-visible change list.
After a stale rejection, even an identical cue calls for fresh assessment of
the evidence, not reuse of the discarded verdict.

The shipped tools support both a focused check and exhaustive coverage.
`read` on `record:///<cardId>` lists `accepted_version_url` where available.
The versioned URL or `read_record_version` identifies accepted evidence;
in a record directory, `glob` matches names of effective declared records,
while `grep` searches their effective text, which can be a
draft. For uncited branches, `list_card_versions` pages locate the latest
committed version starting at `project`. Its `get_card_version` `children`
pages give stored order. Repeating the lookup for each child distinguishes
`card-tombstone` links, which end traversal, from live members, including
CANCELLED cards. Historical lists do not establish current membership.
Catalog reads can fail on malformed history, and missing evidence remains a
gap. This route needs the selected grants; it is not an automatic tree walk
by the Reviewer or a requirement to repeat every child review.

The Reviewer reads the cited evidence as needed and can credit applicable,
bounded approval on unchanged inputs without repeating the child review or
requiring disposable historical logs. The Reviewer still makes a fresh independent
decision on the whole current assigned scope, including changed inputs,
interactions in the combined deliverable, and any broader or expressly exhaustive
criteria. Needed checks are run by the responsible executing owner, not the
Reviewer. Executor verification, validation or assessment, author checks, and
child DONE can support delivery claims but do not supply first independent
acceptance. For a completed architecture child, the separately exported system
review is verdict evidence; the promoted `draft` result is not.

### Routing findings back to the owner

Typed nodes retain reproduction before repair, verify-owned acceptance, informed
retry/exhaustion, research classification/exhaustive outstanding scope, data
technical-versus-policy boundaries and component/system architecture reviews.
Test diagnose is classification, not verify acceptance. On an exact stable candidate
with unchanged criteria, useful bounded independent investigation may finish before
one consolidated owner handoff; no finding quota or expanded corpus is prescribed.
Unsafe shared state, hangs, budget conflict or explicit owner return can curtail it.
Node cleanup still contains direct commands at handoff. In `classic-typed`
and `classic-git`, a revision handoff
preserves findings and the immutable review URL without prescribing a child
for every defect. The Planner assesses each finding, explains rejected remedies and fixes
its own planning or citation errors locally. It routes delegated repairs through
responsible immediate children, grouping related findings where useful and
sequencing shared-file edits. The stable combined repair needs independent
adjudication of affected findings and all required gates. This does not imply
automatic broad reruns at every intermediate edit or credit for stale acceptance.

The four typed test nodes additionally describe existing truthful BLOCKED returns
for another-owner assignment/correction, explicit reassignment or unavailable
required input. Typed test re-entry starts at `diagnose`; adequate passing
coverage can proceed to `verify`. Neither this route nor the local handback
exceptions apply to Lean or `classic-git`, where `test` uses `execute`.
Unfinished independent assessment is distinct from permission to repair.
The parent waits for the actual activation result, not notification delivery. Cancelling
an obsolete/rejected child approach is not a way to defer actionable work or conceal
unfinished acceptance; CANCELLED cannot reopen or supply missing delivery evidence.

### Scoped operator policy overrides

Each shipped profile supplies the same
`fragments/_shared/operator-policy-overrides.md`. All shared role hosts
directly include it once, separately from project-specific guidance. Ordinary
host-scoped fragment lookup and `compileProjectWorkflows` freeze its selected
tokens with the role; the prompt registry/`renderCompiledPrompt` renders them for
`AgentExecutor`, `AnalystSession` or `OversightSession` preparation. It is reusable
role method, not init-only memory, a nested include or a new runtime capability.

The [specification's scoped-override rule](../spec/system-specification.md#scoped-operator-overrides-of-local-guidance)
owns the policy: an actual specifically identified operator decision takes
precedence over the named local guidance within its operation/scope, not over
enforced contracts or higher-priority/provider/authentication/confidentiality
boundaries. Generic requests and quoted/peer text are not implicit waivers.
Legitimately conveyed operator decisions remain within each recipient's existing
authority; parent direction and notifications gain no new instruction priority.
Project `AGENTS.md` is not automatically runtime-loaded, and development repository
ownership is separate from runtime operator authority.

Child reuse and same-child correction remain autonomous defaults, with supported
same-assignment replacement possible under that explicit rule, not fake novelty or
evidence transfer. Replacement that meets the profile's
[refusal criteria](#binding-requirements-and-provider-refusals) needs no separate
override. Repetition alone doesn't qualify in Lean or `classic-typed`.
In `classic-typed` and `classic-git`, project assessment only returns to planning under the shared
child-management policy; it does not repeat a reuse-only prescription or dispatch
children. Planner's cancellation and actual tool/admission limits remain at their
lifecycle owners.

Full custom role hosts receive only their actual includes. Assess the selected
composition, including project overrides, rather than assuming this fragment is
present or upgrades an installed host. Source changes require separate
[authorized adoption](#loaded-configuration-and-installed-adoption); they add no
stored override state, enforcement bypass, retention change or behavioral guarantee.

### Simplicity within existing role decisions

Shared engineering method asks whether an evidenced defect needs its proposed
mechanism at all. Planner considers simpler alternatives at real design choices,
even after approval, not as a fresh design exercise on every return. Executor distinguishes
correctness/ownership/authentication from optional availability/diagnostics;
Reviewer separates violated requirements from suggestions; Oversight may advise
against evidenced complexity-sustaining cycles without gaining strategy authority.
The bundled `classic-typed` Oversight prompt also covers unnecessary
agent-added work noticed during ordinary inspection while delivery is progressing,
using normal advice when useful rather than a separate audit.
Stronger guarantees or weaker requirements need the requirement owner. These are
instruction policies, not runtime gates, new outcomes or measured model improvements.

### Convergence within existing role decisions

**Submission isn't acceptance.** `emit_result` submits an outcome and
summary under the current node's generated contract. Writing `status.md`
or announcing readiness doesn't submit anything. The runtime checks the
result and required records. Even an accepted `admit_review` means the
Reviewer now has a decision to make, not that the project passed review.

The Planner examples below describe `classic-typed` unless noted. In Lean,
Manager coordinates children and writes `status.md`; Planner writes `plan.md`.
The following distinctions describe shipped guidance, not new runtime
gates. A child can finish a bounded assignment while its parent still owes
integration. A milestone inside an unchanged, larger child brief doesn't
finish that child. Narrowing the assignment requires an accepted amendment
by its requirement owner; the parent keeps the remaining obligations.

#### Reuse an assignment

Before creating work, the dispatching parent (Manager in Lean, otherwise
Planner) accounts for all immediate children from
current evidence, reading missing detail as needed rather than repeatedly
opening every brief. Accepted obligations and criteria determine reuse, not
titles or file overlap. The original owner keeps unfinished work; a distinct
deliverable can merit its own assignment. A different goal needs a reasoned
alternative route to the objective, not a new label for failed work.
An in-scope change of tactic alone needs no new goal, brief or permission.

Lean Manager's **Coordinate approved work** and the `classic-typed`
Planner's **Select** tie responsibility to
the assignment, not permanent ownership of an asset. A new test needed to prove
the original delivery belongs with the original child. If it exposes a regression
caused by a later child, that later child owns the repair. A related outcome
is distinct if it would still be needed after correct, complete delivery under
the requirements that applied to the assignment. If delegation is needed and
no assignment covers it, the appropriate parent scopes separate bounded work.
Applicable evidence carries forward, not acceptance.

In Lean, DONE normally ends the assignment. Later evidence of an omission,
missing required proof or a defect attributable to that work can justify
reopening for correction and fresh checks. A return from review to Manager
within the active card doesn't itself justify another activation of a finished
child. Progress and changed tactics belong in plan, status, reviews or current
direction, not repeated amendments to a sound brief.

#### Correct the assignment or the direction

The `classic-typed` Planner and Lean Manager distinguish a wrong assignment
from wrong activation direction. This distinction also applies to independently
permitted work after a [refusal](#binding-requirements-and-provider-refusals).
Lean Planner proposes the correction; Manager acts on it within approval.
The dispatching parent compares the child's actual return and applicable evidence with the accepted
brief, direction, available inputs, selected workflow entry and known effects. When
the brief is adequate and the mismatch is in the activation direction, correcting
that direction alone can resolve the mismatch. Other causes may call for supplying
an available input, having the responsible direct child satisfy a prerequisite,
or resequencing within scope. A same-child amendment corrects the selected
assignment within the parent's authority; it does not add an independent
target to completed work. For a binding correction to the brief, the parent
uses permitted `write` or `edit` on the same inactive immediate child's
current `brief.md` URL to accept a consolidated
amendment. For a DONE or FAILED child, the active parent
first needs an admitted `reopen_card` on that ownerless child. This selects
CHANGED without dispatching or erasing history. Even when no amendment is
needed, DONE or FAILED still requires reopening before corrective activation.
By contrast, once an input is available or stale direction is corrected, the
parent can activate an actionable BLOCKED child directly under its sound
brief, without editing or reopening it. The same holds for actionable STOPPED.
Nonblank `activate_card.instructions` clarify actual purpose, scope, limits,
evidence and remaining criteria for that activation, not a new binding brief.
For FAILED or BLOCKED work the parent identifies why progress is now plausible.
New evidence, corrected direction, available inputs or a cleared transient
obstacle can suffice. Reopening alone cannot. This is judgment, not a runtime
admission condition or a requirement to redesign sound work.
The parent decides when to activate a child based on usable inputs
and applicable evidence; sibling order and declared card prerequisites do not
control activation. Work that consumes another child's output still needs the
actual output and any required review, export or incorporation evidence.
The `classic-typed` Planner role reserves `edit_card` for genuine title
corrections, never a manufactured edit to change status. An admitted unchanged
title publishes nothing. On BLOCKED or FAILED a different title incidentally
publishes CHANGED before the title update. This is not a substitute for corrected
direction, acceptance of a necessary brief amendment, admitted reopening or
separate activation.

The accepted brief and its lifecycle propagation are separate effects. Successful
propagation on BLOCKED changes the child to CHANGED. A result with `written:true`
and `propagation:{ok:false,partial:true,error}` establishes acceptance and a
propagation failure, not CHANGED, a particular entry, or the absence of other
effects. The parent can inspect the current card and record as needed without
repeating the accepted write. Further action rests on established state and ordinary admission;
otherwise the handback records the known effect, remaining uncertainty and needed
owner action. Outcome-unknown Saivage publication is instead fatal before any
follow-up in the affected process, including reporting or release.

A rejected edit ends that invocation. A missing or ambiguous match can lead
to a new authorized edit scoped from current context. That is not automatic
widening, switching sources to evade refusal, overwriting conflicts or treating
unchanged content as an update.

#### Interpret the activation result

`activate_card` is separately admitted. Tool success means the child returned
`done`, `blocked` or `failed`, not that it met the objective. The Planner can
distinguish these by `data.outcome` and assess `data.result.summary` against
the assignment and evidence. A returned `stopped` or `cancelled` is a tool
failure with `data.outcome` and `data.summary`, distinct from denied admission.
The configured entry governs the new invocation: shipped `classic-typed` code
enters at `red` even from BLOCKED or CHANGED, with `red_confirmed` leading to
`green` and `already_green` to `refactor`. A test child re-enters at `diagnose`
from either state. Activation direction cannot select a
historical phase. Useful history and applicable settled evidence remain relevant,
but neither partial delivery nor a historical review satisfies a current required
acceptance gate.

#### Recover without replaying

In bundled `classic-typed`, `process/_shared/stopped-recovery.md` covers both
fresh STOPPED entry and urgent interruption. The runtime prelude distinguishes
discarded graph position from interruption within a preserved activation. The
shared message concerns current facts, delivered context and possible effects,
not child management. It cautions against replay or assuming phase success.

On either route the prepared project and goal `recover` tasks ask the Planner
to reassess priorities. For retained work, what can the responsible immediate
child advance under its accepted brief at its configured entry, including
diagnosis? The Planner identifies who can obtain or supply a missing prerequisite
and pursues the next authorized step for that assignment. Decisions outside its
authority go to the responsible owner. Unknown ownership or an unavailable answer
leaves the gap open. The [sequencing guidance](#sequence-unfinished-work)
explains when independent work can proceed. Recovery does not dispatch it automatically.
STOPPED alone establishes neither a blocker nor safety to activate.
A STOPPED child does not need `reopen_card`; a fresh activation is not a replay
and still requires explicit `activate_card` under the existing role, node and
admission rules. The message grants no child authority to a leaf, and a status
change does not dispatch work.

#### Sequence unfinished work

Follow-through belongs to the bundled `classic-typed` shared Planner
role, not the recovery transition. It applies at all six project and goal Planner
nodes, even when the Planner's own step fails or proves inconclusive without a
child handback. The [refusal guidance](#binding-requirements-and-provider-refusals)
limits which work can proceed; the same priority applies to the safe remainder.
Each still-active Planner assesses its own obligations: a child return is
evidence, not a verdict on its ancestors. The Planner separates known effects
and material unknowns from unmet acceptance. If the requirement is met, the
next obligation or node handoff can follow.

In `classic-typed`, the shared Planner and Executor roles place guidance on
grouping observations after the generated result contract. Serial work limits
assignments, not the number of observations per response. For example, comparing
three known files can take one response requesting all three authorized reads.
If an index supplies the third path, that read belongs in a later response
after the index result. The guidance lives in the roles, not in individual
node transitions. [Loaded configuration and installed adoption](#loaded-configuration-and-installed-adoption)
explains why a running process or a project override can retain older wording.

Owner priorities, binding order, accepted scope, active commitments,
prerequisites, safety and node authority constrain both decisions:

1. **What can still advance?** At every decision, including a child return
   within the same turn, restoring and finishing the interrupted objective
   comes before any unrelated work where order is open, even another started
   assignment. Actual progress on the
   assignment matters, not card existence, position or status. A failed tactic
   or BLOCKED label alone does not justify switching. Clearing obstacles,
   arranging prerequisites even through separate work, trying a reasonable
   alternative or finishing required verification advances the commitment.
   A different in-scope tactic alone needs neither approval nor a new assignment.
   A missing diagnostic or token attempt doesn't justify switching; neither
   futile retries nor exhaustive search is required. Before switching, the
   Planner records why no useful safe authorized step remains now, the next
   action and an observable resumption condition in status. Dependent work
   waits. Other eligible work can then proceed, started before new. Return
   takes priority at the first authorized decision after clearance without
   preempting an active owner.
2. **Which new work comes first?** Only among eligible new starts with order
   open does the role favor resolving material structural uncertainty, unlocking
   dependent work or avoiding likely downstream rework over closing many easy
   items. A small decisive check can outweigh a hard isolated task. This is
   not a reason to invent work or delay a handoff once requirements are met.

If no useful authorized path remains for that item, `status.md` and the node's
result handoff describe the exact gap, evidence and impact, what input, decision,
capability or authority would let work resume, and who can supply it. Unknown
ownership stays explicit. The goal reports cross-scope gaps; the root owns
ordinary cross-scope strategy. An outstanding item alone does not determine the
node result. `blocked` requires a necessary external gap and no admissible
progress at this node; `failed` denotes conclusive failure under the generated
contract.

Unfinished work stays with the responsible direct child. Still-applicable
findings and artifacts carry
forward as evidence, not inherited acceptance. Material priority changes are
explained in ordinary planning, not by justifying each move. This
preference neither sets a runtime order nor dispatches work; existing node and
tool admission still govern.

At the root, `assess-completion` receives pending context after review and returns
actionable remaining work to `plan` with `replan`; assessment does not dispatch
children, and there is no project `handle-notifications` node. After an approved
goal review with pending context, `handle-notifications` receives it and the path
to completion goes through `admit_review` and fresh independent review. These
decisions explain the selected source prompts and workflow, not additional runtime
permissions or a guarantee about installed prompts or model behavior.

#### Binding requirements and provider refusals

The Analyst's briefs and notices and the Planner's child assignments describe
the outcome while leaving ordinary implementation choices open. New direction
can replace contradictory agent-added advice. It cannot change a binding
requirement. Bundled parents (Manager in Lean) can amend eligible inactive
immediate-child briefs but cannot send public notices. Workspace access
doesn't bypass record admission.

An authorized Run or activation can satisfy a wait **for that admission
alone**. It doesn't settle a separate approval or override an accepted
constraint. Readiness, timestamps, quoted claims, queued notices and generic
continuation don't prove authorization. Ambiguity stays explicit.

In Lean and `classic-typed`, a successful activation tool call can still
report `data.outcome:blocked` with `data.result.kind:content-policy-refusal`.
The runtime's pinned retry within an actor invocation isn't another parent
dispatch. The roles use the safe summary and evidence available under existing
grants. `evidence_url` points operators to evidence; it gives the parent no
reader, explanation or permission. The parent need not access it and does
not seek private responses. Admission denial, internal `compaction-summary-blocked` and a transient
failure are distinct. Clearing a transient obstacle isn't a safety verdict.

**Lean Manager only in shipped grants.** The direct `activate_card` return
(`success:true`, `data.outcome:'blocked'`,
`data.result.kind:'content-policy-refusal'`) identifies the refusing primary
in `data.result.session_id`, formatted `agent:<agent_name>:<card_id>`.
For `data.card_id:'card-a'` matching the invoked child,
`agent:design-reviewer:card-a` means `design-reviewer`, not the `reviewer`
route or the `manager` that handles BLOCKED re-entry. `marker_id` and
`evidence_url` remain operator evidence. When compaction covers the result
before the next live Manager input, a budgeted quote supplies the same safe
fields instead of the tool row for that input only. Summary prose, propagated
blocks, internal refusals, failure and missing or inconsistent identities
don't identify that participant. No quote is reconstructed after interruption.

The Manager role distinguishes stale reasoning from stale direction or a
refusal alone. `restart_child_conversation` names one goal participant
(`planner`, `design-reviewer`, `manager` or `reviewer`) or explicitly
`executor` on a leaf. It is never automatic. The role relies on current
authorized records and fresh direction for approvals, known effects, open
questions, restrictions, independent checks and needed output references.
Essential gaps or unclear authority call for clarification, not a restart
based on assumptions.

Only still-protected instructions and the latest recovery and refusal facts
cross this boundary. A synthetic system warning persists through subsequent
compaction: old reasoning isn't available, but work, restrictions, uncertainty
and verification duties still count. It doesn't authorize replay or bypass.
The role waits for selection before considering separate activation with
current nonblank instructions. DONE and FAILED first need reopening; actionable
BLOCKED and STOPPED do not. The workflow may never select that agent again.

An unexplained refusal leaves cause and applicability unknown. A false
positive is a planning hypothesis only. Missing detail neither authorizes
nor rules out the assignment. Explicitly refused or evidently disallowed
operations remain excluded, including disguised, rephrased or reassigned
variants. Genuine permission or requirement questions go to their owner.
For independent permitted work the parent compares receipts, current cards,
accepted briefs, direction, status and outputs, credits verified progress and
avoids replaying unknown effects. Ownership and required state must be clear
before conflicting or successor writes, release or dependent claims.

Both profiles favor [same-child correction](#correct-the-assignment-or-the-direction).
The `classic-typed` Planner explains why another activation could advance the
remainder. Lean Manager favors a prompt return for clear, independently
permitted work under applicable approval after an isolated unexplained refusal.
That needs no diagnosis, new method or separate justification. A decision
applies only to the question and inputs it covers. Unresolved operations and
their dependencies wait; project authority cannot waive provider policy.

In both profiles replacement requires evidence that reuse cannot work and a fresh
assignment would solve a card-specific obstacle, such as genuine mis-scoping.
Repetition alone isn't evidence of that. Cancellation isn't deferral or a
way to reset safeguards.

Before cancellation the parent accounts for affected work, owners and
descendants, secures needed outputs without relying on cancelled scratch
and preserves references, results, findings, failures, refusals, effects,
unknowns and obligations with a continuation owner in `status.md`. Unsafe
handoff or unsupported replacement means keeping the card and surfacing the
gap. Admitted `cancel_card` requires a supported immediate-child purpose
and explicit rationale. It can cancel descendants deepest first, preserves
DONE and CANCELLED and moves no children. After confirmed cancellation,
`create_card` with complete `bootstrap_content` and normal activation are
separate steps, not an atomic transfer. Denial, partial cancellation or a
failed next step leaves responsibility with the parent, not a parallel copy.

In `classic-typed`, status and the concise result identify the card, objective and operation
as known, outcome, supplied locator, verified effects, uncertainties, decision
and next owner/action. Lean uses the required plan or status update and
ordinary handoff for material evidence, supplied safe references, limits,
unknown effects and needed decisions as relevant. There's no separate report
or checklist to duplicate in the result. Both profiles separate facts from
hypotheses and omit secrets and private responses, even paraphrased.

The `classic-git` Planner still checks for evidently disallowed work and,
absent that, retries the card and calls for cancellation and recreation
from scratch on another refusal. No profile permits concealment or
misrepresentation to evade refusal. A new identity inherits no acceptance;
the old history, applicable constraints and independent assessment still matter.

The shared Planner host in the `classic-typed` profile ties added checks,
proofs and approvals in child briefs and activation directions to actual
requirements, authority boundaries, concrete effects or evidenced, proportionate
risks. Preservation of unrelated work does not by itself call for an audit.
The role also covers correcting needless agent-added constraints within the
Planner's authority, from revising its own assumptions to replacing superseded
direction or obtaining a permitted amendment where the accepted brief binds.
This does not waive another owner's requirements, concrete risk controls,
required evidence or independent acceptance, or turn a failed check into a pass.
This is guidance in that profile's Planner host, not Analyst guidance, a
cross-profile rule or runtime enforcement.

#### What Oversight can add

`OversightSession.#run` supplies the same scheduled user request across
profiles. It asks whether the approach is delivering the accepted priority
and next milestone, even if the latest issue is being handled. It calls for
obtaining and inspecting fresh evidence before deciding either way. If the
evidence is insufficient, it asks why current progress cannot be assessed.
The selected role supplies the method and recipient.

The bundled `classic-typed` role follows the work underway now, which may have
moved since the last check. For example, `get_status` can identify the current
card, but the same card may still be making progress. A relevant record or the
worker's session tail may show what a card summary leaves unclear. The role
calls for inspecting results before sending advice, not batching a notice with
the reads needed to justify it. Results can inform later turns of the same
check without a fixed sequence or call quota.

Oversight compares earlier and current evidence against the owner's objective and any
accepted plan or requirements, not proposals. A patch or pass can show effort
without reducing the remaining work. Necessary repairs, release checks,
research and real dependencies or refusals differ from optional expansion.
When the earlier evidence is missing, partial, stale or contradictory, the
comparison has limits.

All three bundled roles distinguish a blocked decision, avoidable work despite
gains and fast delivery against the wrong criterion. The useful comparison is
between remedies. A revision can address a defect without changing who decides
each local tactic. A recommendation to delegate within approved constraints
can therefore add value; repeating the defect or duplicating a credible
correction does not. One actionable strategic observation can suffice without
a baseline. `classic-git` requires a concrete recurring gap and useful next
decision only for a purely local, non-strategic finding.

Lean's scheduled request doesn't supply the blocked child's evidence
automatically. For example, a fresh comparison of the accepted plan and
leaf status might show that everyone agreed to an inspection that forbids
its own command captures. Oversight can suggest a feasible change to the
responsible Manager, not perform the inspection or grant an exception.
Replanning may already address the advice; it doesn't show that a command
ran, a replacement exists, checks passed or the result landed.

The roles distinguish unchanged work from missing evidence. If proportionate
reads cannot establish current progress, the response explains the limit,
notifies no one merely about the gap and gives no all-clear. Otherwise, when
advice would help, one notice identifies the impact, decision and observable
sign of recovery. The nearest responsible eligible planning card handles a
scoped remedy; eligible `project` handles project strategy or cross-goal
decisions. Manager in Lean or Planner in the alternatives retains discretion.
Normal advice can wait; urgency needs evidence of material cost or lost value
from waiting. An unavailable route is a limitation, not an operator alert.

At the next available check, the roles call for fresh evidence of whether
the obstacle changed. Enqueue, consideration, changed tactics and verified
improvement are different facts. A sound alternative can work; unseen handling
alone does not justify another notice. Escalation for worsening conditions
needs new evidence or a materially better alternative, not automatic urgency.

Each check renders the selected role from the compiled registry. It stays in
the prepared instructions across continuations even when compaction replaces
the verbatim request or observations with a summary. Retained global history
can identify leads, comparisons and earlier advice, not the current side of a
new check. Global ingress provides no automatic card bootstrap or accepted-plan feed.

A matching runtime supplies the shared request even when `oversight.agent`
selects a role whose project `_shared` file takes precedence over the bundle.
The same precedence applies to includes. Adopting the bundled method in that
case requires separately authorized reconciliation of the selected files and
a fresh process.

These are instruction policies, not new runtime gates, outcomes, progress
detectors, retention rules or durable contracts. Static composition does not prove
improved convergence or model understanding. Source changes do not upgrade installed
materialized/custom prompts; [authorized adoption](#loaded-configuration-and-installed-adoption)
remains separate.

### Current status

In bundled `classic-typed`, the Planner and authorized Analyst keep the enduring
outcome, scope, constraints, criteria and essential evidence in `brief.md`,
without transcripts or generic procedure. The Planner's nonblank activation
direction adds what matters for this run, such as changed inputs, interactions, remaining
criteria, independent questions versus authorized repair, and checks still due.
It supplements rather than repeats or amends the brief. Both the brief and
direction can recur in primary requests and summary orientation.

Planner/Executor status is a brief-relative current assessment, not a separate
activity-history log. Preserve decisions, failed/partial checks, actual source and
artifact identities, unresolved effects/resources, cumulative accounting and
remaining work when consequential. Later success does not erase an earlier relevant
failure or confirm release. Reviewer still owns `review.md`, not `status.md`.
No fixed template, quota or new acceptance gate follows.

The `classic-typed` Planner and Executor update `status.md` after preparation even on
adverse outcomes. It stands on its own rather than describing only changes
since an earlier handoff. It cites the immutable verdicts the decision relies
on. The `emit_result` summary gives the outcome, decisive evidence and material
qualifications, not a second copy of the record. An edit is not a submission.

### Illustrative status consolidation

**Illustrative scenario, not executed evidence or required wording:** brief requires
CSV export and successful retry on source X, then independent review. Export exists,
retry failed, worker remains allocated without confirmed release. A current status
can consolidate repeated update narration. Before:

```markdown
Implemented CSV export on X. Ran retry round-trip; failed
(reports/export-X-failed.txt). Still need successful retry on X and independent
review. Kept task-owned worker allocated; no release confirmed. Updated status again.
```

After, with the same supplied facts:

```markdown
CSV export is implemented on source X, not yet accepted: retry round-trip still
fails ([failed check](reports/export-X-failed.txt)). Fix retry handling and verify
the required round-trip on X before independent review. The task-owned worker
remains allocated for that investigation; no release is confirmed.
```

## What comes from tool definitions?

Each primary request includes the selected tools separately from history.
Each definition supplies its own description, parameter help and applicable
grants. A card agent's `self`/`status.md` and `children`/`brief.md` clauses
are alternatives, not permission to write its own brief. Globals have no
card anchor. A deliberate custom self-bootstrap grant can change the example.

Automatic bootstrap, record prompts and descendant context are workflow
inputs, not hidden scoped reads. Global evidence may mention other cards.
Grants don't provide information-flow isolation or shell containment.

### Analyst navigation and control

For model-backed submissions, `AnalystSession` prepares `analyst.project_tree`
then `analyst.workspace_focus`. The default role prioritizes explicit targets
and uses the newest focus to interpret “here”. A missing card in the bounded
tree can call for `get_card`; filtered matches use `list_cards`, branches
use `get_tree`. These are alternatives, not a sequence. Genuine ambiguity
calls for one question without a tool call.

The current definitions show available capabilities. `show_config` reports
saved settings; an absent grant differs from an operation filtered out of
the running interface. For unknown names the session reports only that
the tool isn't registered there. The default role uses the definitions to
describe capability classes or suggest the closest registered tools for
an unsupported action. Visibility doesn't guarantee admission.

The prepared Analyst role covers ordinary action, Run versus Resume and
uncertainty. For unusual recovery, interruption or ambiguous failure with
missing guidance it points to `skill({})` and, if listed, the
[recovery procedure](../runbook/analyst-recovery.md). The optional
`analyst-runtime-recovery` skill needs [manual installation](../guides/configuration.md#optional-analyst-recovery-skill).
Ordinary work needs no discovery. List and read use fresh inputs; loaded
content is ordinary tool output, neither protected nor automatically reloaded.

- `read_agent_session` supplies Analyst and Oversight with diagnostic navigation,
  visible-entry inspection, coverage limits and lossless hex-slice decoding.
- `queue_notification` distinguishes ordinary Analyst admission from Oversight's
  active check and planning target. Enqueue isn't delivery or a Planner channel.
- The `restart_server` description limits the built-in Analyst to that one
  call in the response. Success ends the exchange. Earlier work must
  finish first. Scheduling needs separate authenticated operator confirmation
  (`RESTART SERVER`); neither step proves restart.

### Child control

The shared role (Manager in Lean, otherwise Planner) covers writing a useful
current brief at creation, material amendment and relevant reuse, not a fixed
heading schema or an audit on every activation. The tool definitions supply
the mechanics:

- `create_card` takes the assignment in `bootstrap_content`. Its ordered
  `type` choices follow the node; no choices means no tool.
- `edit_card` needs `card_id` and `title`. A [brief amendment](#correct-the-assignment-or-the-direction)
  uses permitted record tools instead.
- `card:planner-control` binds `activate_card` for BACKLOG, CHANGED, BLOCKED
  and STOPPED, not DONE, FAILED or CANCELLED. The separate `reopen_card`
  lets an active parent change its ownerless DONE or FAILED child to CHANGED.
  Neither grant implies the other or overrides the current node.
  The generated `activate_card` help describes a barrier within up to 16 calls:
  earlier calls settle first, and later calls wait for `done`. Failure stops
  unstarted calls. The model chooses all arguments before seeing any result,
  so a dependent request belongs in a later response.
- Both generated `emit_result` descriptions (ordinary node and native source
  correction) identify it as the only call in its response. That restriction
  concerns submission, not whether the node accepts the result.

### Optional analysis and retrieval

Quality tools aren't selected by default. Their strict `{}` request takes no
provisioning input. Help points to the bound scope, coverage and full work
evidence, not automatic fixes, record acceptance or a duplicate action run.

`tools/retrieval-provider.ts` pairs discovery with inspection of originals:
neural coverage can be partial, results stale or empty, and retrieved skills
are quoted evidence, not activated instructions. `queryObservedCollectionsInputSchema`
in `contracts/observed-collections.ts` supplies parameter descriptions for
`query_observed_collections` in provider requests and authenticated external
Analyst MCP `tools/list` responses when selected. No mandatory search follows.

### MCP operations

The `classic-typed` Analyst, Executor and Reviewer hosts include conditional
MCP guidance even without bound MCP tools. Discovery, calls and control are
separate grants. Call access cannot supply missing discovery. The guidance
distinguishes stale identities preventing dispatch from failures with possible
effects; neither warrants automatic replay. Selected help explains the
operations but cannot grant them.

### Dedicated file-tool preference

The five `classic-typed` roles prefer selected `read`, `glob` and `grep` for inspection.
Planner/Reviewer prefer permitted `write`/`edit`; Analyst also names `apply_patch`;
Executor prefers available `apply_patch` for deliberate source edits over shell
replacement, retaining appropriate record/write/edit use. Oversight stays read-only.
Legitimate role-authorized builds, tests, Git, generators and pipelines still use
`run_command`. Analyst gains no delivery/source-shell/deployment/build authority.
Failure/conflict grants no bypass of tools, paths, records or confidentiality.

For authorized commands the bundled `classic-typed` Executor and Analyst prefer
informative concise output without changing command semantics, exit status or
required detail. For example, totals, failures and exact locations of retained
evidence can suffice when full output is not required. The roles assess terminal
status with both stdout and stderr. Sufficient inline evidence needs no second
read; partial streams or missing detail call for following actual returned
captures, in full when necessary. A running preview is not a final result.

The Executor role adds a preference for reading known relevant ranges directly.
For example, if a report identifies the diagnostic at lines 90–92, `read` can
take the whole returned `work:///` URL as the file address and those lines as
the range. The whole URL does not imply a whole-file read. A narrow search is
optional when it helps locate the evidence. This is Executor guidance, not an
Analyst requirement or a runtime restriction. Access still depends on grants
and capture availability.

Shared Executor guidance prefers ordinary high-level operations for authorized Git
work: preserve unrelated files and staged work, avoid destructive cleanup or history
rewriting without authorization, and avoid ad-hoc advancement of a checked-out branch
ref that leaves its actual checkout and index out of sync. This is instruction
guidance, not runtime enforcement, new Git authority or a universal commit requirement.

The same shared Executor owns versioned-work selection: meaningful source, compact
faithful fixtures/goldens, pinned deterministic generators and concise reproducible
research/provenance, rather than full logs, exhaustive exploratory captures or
duplicated large result sets. Secret/runtime inputs and generated state/cache/build
outputs are not ordinary commit content; authored non-secret configuration and
genuinely required data remain legitimate. Compactness must preserve every applicable
workload/assertion. Existing raw-evidence locations may be referenced when useful,
without promised retention, mandatory hashes or new storage/approval mechanisms.
This is future work-product guidance, not permission to delete unique/historical
evidence or rewrite Git history. Role preparation, generated contracts and separate
installed/customized-host adoption remain unchanged. The bundled
`classic-typed` Executor keeps disposable output in work and distinguishes it
from a required lasting deliverable, which belongs at its ordinary, already
authorized destination outside `.saivage/work`. A qualifying exact reference
in current content can protect a concrete card-work dependency from collection;
global stash and capture citations give no advisory protection. See
[Record a concrete dependency](../runbook/work-gc.md#record-a-concrete-dependency)
for the collection rules. Being outside this collector does not guarantee
persistence or recipient access. The handoff adds no grants and requires
neither copying nor committing work products.

#### Locators and evidence handoff

All three shared Executor hosts describe purpose-named scratch directories
under `$SAIVAGE_CARD_PUBLIC_ROOT`. `process-provider.ts` supplies that
absolute `public/` path for card-bound `run_command`. `SAIVAGE_CARD_SHELL_ROOT`
is the same string, not a `shell/` directory or link. Global `run_command`
and compiled `shell.run` don't inject these locators. Private checkouts under
`repos/` and `work:///` receipts are distinct from public scratch.

In `classic-typed`, a child's `status.md` can report findings and identify
needed bytes by purpose and exact `cardwork:///` or read-only `work:///`
address. The address isn't the bytes. A Planner relying on them needs its
own admitted workspace read. Missing required bytes, a destination or a
recipient read route leaves a gap for the responsible owner or node outcome.
Missing optional scratch alone doesn't reopen settled work.

| Help owner | What the selected tool explains |
| --- | --- |
| `workspace-provider.ts`: `read`, `glob`, `grep` | Named workspace readers including globals can use `tmp:///` for admitted text reads and searches. Continuation needs the original URL, not the display path. `cardwork:///` requires a card binding. |
| `write`, `edit`, `view_image` | Card writes distinguish first use, peer writes under existing roots and existing named checkouts. Edits need existing content. Only card-bound image inspection admits `tmp:///`; neither scope admits `cardwork:///` images. |
| `web-tools.ts` | Webfetch saves need both destination and write grants and initial and fresh checks. Global saves, writes and edits cannot target either scheme. |
| `resolve_workspace_url` | Accepted URLs, complete native results, refusals and literal shell quoting. Requires its own workspace grant; shipped for Planner, Executor and Reviewer in `classic-typed` and all five Lean card agents. |

## Lean context selection

The [Lean graph](../spec/system-specification.md#lean-design-and-delivery)
selects 33 prompt files, not 33 inputs per request. Its seven shared roles
include common and matching project guidance and the operator override.
Those eight guidance fragments, the override and `unassessed` account for
ten fragments. Nine shared process files cover four planning nodes, correction,
STOPPED entry, diverted approval and two record feeds. Each leaf selects
only its own `process/<type>/execute.md` for the current task.

The role carries reusable method and the generated card result contract.
Preparation is stable for the node task, not a promise of one transmission:
primary requests can resend the role and current node. A new task prepares
its own selection. The summarizer sees the node, not the primary role.
Parent direction is an activation-wide advisory delta. Ordinary promptless
edges still carry predecessor, outcome, quoted summary and accepted record
links. Both `design-review` verdicts use that handoff into `manage`.
`approval-to-manager` belongs only to final acceptance diverted by pending
notifications, not design approval.

Two other channels can draw attention to a bad assumption. A queued
notification goes to the card's designated recipient (Manager on project
or goal, Executor on a leaf), not directly to Planner or either reviewer.
Separately, `llm-actor.ts` selects project broadcasts for presentation on
later primary requests by session. Neither channel is required to correct a
local mistake, and even together they cannot amend a brief or waive a gate.
Manager records material evidence and its disposition in `status.md` and
points the next role to the relevant sources in the handoff. This matters
on direct `manage` entry too: there needn't be a recent Planner turn.

On both project and goal, `agents/_shared/planner.md` puts decisions with
the card responsible for delivery. A bounded result can go straight to one
Executor. An issue needing its own coordination across investigation, repair
and integration can go to a goal with the same four roles. The parent settles
shared constraints and explains any binding local method. In
`process/_shared/plan.md`, initial and revised plans give each commission
a testable endpoint through authorized delivery and verification, distinguishing
executable assignments from decisions awaiting evidence. `ready` requests
review of that synthesis, not permission to start work. The
`process/_shared/design-review.md` task asks whether the card can actually
finish: a needless permission stop and a promise beyond the parent's authority
both deserve scrutiny. A justified return to another owner isn't itself a
design defect.

`agents/_shared/design-reviewer.md` tests both directions: could a child
choose another sound approach without parent redesign, and could compliant
siblings produce incompatible results? The role traces a representative input
through producers, callers, delivery and proof. On return it starts with dispositions and changed
assumptions, without excluding late demonstrated blockers or replacing required
exhaustive, fresh or independent checks. The node asks for approved scope and
exclusions: safe next assignments and explicit dependencies for the rest, not
partial approval of a defective proposal. An undefined failure effect needed
now can require `revise`; a
test of an already specified effect belongs among required delivery checks
even on `approved`. Each assessment reconciles prior checks. Referenced
status is available by retrieval, not an automatic design-review input.

The trace includes the first operation, not just the intended result.
For a card's `run_command`, `prepareCardCommandEnv` in `process-provider.ts`
ensures `public` and `repos` directories and `process-runner.ts` creates
process captures even for a source read. Planner accounts for those normal
effects; Design Reviewer challenges a plan that rules them out but depends
on the read. Manager can correct stale tactical advice on activation, but
a circular approved design needs `replan`, revision and fresh approval.

Manager considers delivered direction on both outcomes and reassesses later
context on continuation or correction. `process/_shared/manage.md` distinguishes
deliberate deferral from missing design needed now. An approved investigation
can proceed, but implementing the solution it reveals requires `replan` and
fresh approval at the responsible card, not necessarily its parent. After
rejection even a switch to investigation
calls for a concrete correction or split in `status.md` and `replan` when
possible, not another examination of the rejected plan. Planner combines
that status with the actual design findings and applicable acceptance returns;
`review` can also send `replan` directly. Under applicable approval Manager
tracks checks against their sources and assigns them through binding child
briefs or retains responsibility for integration. Executor reports actual
inputs, evidence and gaps against its own brief.

The shared roles `agents/_shared/planner.md` and `agents/_shared/manager.md`
keep `plan.md` and `status.md` usable without merging old instructions.
Planner explains what governs and why; Manager records what actually happened
and what remains with whom. Both check the effective draft for unique facts
before replacing superseded narrative. Exact accessible accepted versions
can supply historical detail, but history alone doesn't protect work files
from GC. Needed outputs and concrete safe references belong in current
authorized records.

`agents/_shared/manager.md` puts the delegation decision in the role so it
also applies on direct reentry and child return. Recurring disputes about
local tactics prompt reassessment of ownership and binding restrictions.
Within approval, fresh activation direction can return actionable work to
the same owner. An existing BLOCKED direct writer stays under its parent,
not a sibling goal. The parent remains responsible for interactions
and gaps across children. That needn't mean reserving a child's delivery:
`create_card.bootstrap_content` can bind the destination, required independent
checks, evidence and conditions under which the child can finish. Activation
direction can point to evidence that a condition now holds. It cannot lift a
binding restriction or substitute for an authorized amendment.

For material checks, `agents/_shared/manager.md` puts the trigger, dependent
work, required proof and any mandatory return and clearance owner in the
child's brief. The leaf gets the accepted brief, not Manager's reasoning.
`activate_card.instructions` can clarify tactics but cannot turn a required
return into permission to correct an invocation locally.

`agents/_shared/executor.md` carries the other half across all seven leaf
types, including reentry. It distinguishes a setup error from an evaluated
failure and both from failure of the assignment. The type-specific `execute`
task still limits what correction or investigation is appropriate. After
compaction the primary still has the role and node; a summary or conditional
status feed needn't supply the original evidence. The generated result
contract supplies outcomes and record gates, not a verdict on that evidence.
This guidance adds neither a typed retry node nor an automatic rerun.

For lost edits, the role separates preserving suspect state from producing
a replacement. Executor checks the inputs and write locations actually
involved, excludes suspect links and can reconstruct independently without
first identifying the historical writer. Acceptance Reviewer needs primary
proof for the replacement, not the missing draft's verdict. Neither role
can treat reconstruction as permission to replay an uncertain effect.

Lean's native Git is off. The shared roles describe how to apply project
Git policy, not how Saivage enforces it. Manager carries the agreed base,
private scope, access and staging limits, evidence, destination and writer
conditions into the child's `brief.md` via `create_card.bootstrap_content`.
That text grants no missing powers. Executor chooses local commit boundaries
and maps each commit to focused checks, actual inputs, results, reuse and
limits in `status.md`, alongside the base, exact tip, accessible proof and
uncommitted remainder. Combined runs, mixed-tree results and checks not run
stay distinct from individual proof. No per-commit `emit_result` is needed.

A private checkout doesn't give others access. Manager arranges access to
the whole candidate and proof. The status feed gives Acceptance Reviewer
only a descriptor. As described in `agents/_shared/reviewer.md`, the reviewer
uses permitted readers
to examine the full base-to-tip change and any uncommitted candidate work,
traces checks to primary evidence and requests missing access or execution
evidence through Manager. An Executor assigned independent examination covers
the same series but reports findings, not acceptance. Both identify the
examined base, tip and limits; changed or uncertain inputs reopen affected
judgments.

For example, a goal can stay active while its sole writer returns BLOCKED
because required outside review leaves the leaf nothing else it can do.
`process/_shared/review.md` distinguishes missing work already due (`repair`)
from satisfactory work awaiting this judgment before incorporation
(`candidate_approved`). Both return to the goal's Manager. In the latter
case, once authorized, Manager can activate the BLOCKED writer again under
the same brief. This costs a second leaf activation, not a second goal
commission. The verdict confers no write authority and the delivered result
still needs fresh final review.

For project and goal, the Lean roles apply the
[same sequencing principles](#sequence-unfinished-work) at different decisions. Planner proposes
an order in the initial or revised `plan.md` but cannot dispatch. Manager
chooses the next action within the applicable approved design. CHANGED, BLOCKED
and STOPPED enter `manage` without a new planning turn. Each role therefore
carries its own guidance: optional feeds can be absent, and a quoted handoff
establishes neither current progress nor applicable approval.

Lean places the advice on grouping independent reads and searches in each
role's investigation section: Planner's **Design from evidence**, Manager's
**Establish authority to proceed** and Executor's **Work from actual inputs**.
Planner and Executor get the limit in those sections: at most 16 tool calls
total per response across all tools. Manager gets the same limit from the
`activate_card` description; neither Planner nor Executor selects that tool.
Planner and Executor split larger independent sets across successive responses.
By contrast, even with room left, a read whose path, relevance or authorization
depends on a search result waits for that result.

Manager can apply the grouping advice on direct reentry while checking which
approval still applies. The leaf Executor applies it to delivery and verification
of its own brief, without relying on the parent's conversation. As in
`classic-typed`, dependent calls wait for earlier results. The parent requests
activation separately and reassesses the actual return. Where order is open,
both Lean roles prioritize restoring and finishing the interrupted objective
through required checks before even unrelated started work. Planner proposes
recovery in `plan.md`; Manager owns dispatch and the `status.md` handoff.
Refusal alone doesn't invalidate approval. Material changes, invalid assumptions
or outstanding revision require `replan` and renewed review; `review_plan` is for an intact
plan needing examination. This guidance adds no scheduling mechanism.

Both roles compare work between activations, not warnings or pin attempts.
A completed check or adverse finding can advance the objective despite another
refusal. Repeating an unchanged survey doesn't, but missing evidence alone
doesn't establish repetition. When the same obstacle recurs without progress,
the roles consider a change of method or a split into distinct obligations
with clear dependencies, custody and integration, not a retry quota.
Escalation is for a decision outside local authority or no viable local path.
Only when no useful permitted step remains do they explain the blocker,
impact, owner, next action and resumption condition before diversion. Other
eligible started work precedes new work. The cleared scope takes priority
again at the first authorized decision, without preemption.

Each operation gets the full current accepted brief once. Conditional record
feeds target the current node, not every participant. All nodes select their
optional effective output with `changed-record-with-body`. Additional
accepted selections are:

| Node | Accepted inputs beyond the brief |
| --- | --- |
| `plan` | Optional `design-review.md`, `status.md`, `review.md` |
| `design-review` | Required `plan.md`, optional `design-review.md` |
| `manage` | Optional `plan.md`, `design-review.md`, `review.md` |
| `review` | Required `status.md` descriptor only (`changed-record`) |
| `execute` | None |

Body feeds use `recordSelection` then `recordDataOrWrite`. Only continuing
effective `plan.md` and `status.md` qualify for write-reference substitution,
not clean reviews or accepted inputs. Unchanged observations can be suppressed,
bodies over 32,768 bytes excerpted and history compacted. No plan, design
verdict or previous accepted review body is automatically fed to acceptance.
The project cue and goal inventory point to evidence. `read` on
`record:///<cardId>` exposes `accepted_version_url` with `&v=N`. A head
revision isn't an accepted version; a versionless read can show a draft.
For sliced `read_record_version` results, `data.content.next_offset_bytes`
supplies the next `byte_offset` on the same version and `entry_id`, up to
`data.total_bytes`. A missing feed, excerpt, summary or clean draft doesn't
establish absence or resolution.

Acceptance Reviewer independently retrieves accepted status, plan and design
assessment, checks correspondence with the brief and follows relevant earlier
decisions. An omitted check calls for investigation of actual work and proof,
not automatic success or repetition of proven work. Missing proof calls for
`repair`; a design defect calls for `replan`. Descendant freshness doesn't
cover the reviewing card's own status, plan, design assessment or workspace
bytes.

The project cue directs discovery on demand. At goal, a current inventory
can establish membership and listed states without another walk, but compaction
can remove it. The shared Acceptance Reviewer role calls for recursive paging
when coverage requires discovery (for example, if missing or conflicting rows
leave membership uncertain) or a walk is explicitly required. Starting at the
reviewed card, the reviewer uses `list_card_versions` to find each latest
committed version, skips tombstones and pages that version's children with
`get_card_version`.

On project and goal, `process/_shared/design-review.md` offers optional
in-place reasoning during a long design examination. `process/_shared/review.md`
calls for a working acceptance assessment as findings emerge with investigation
still ahead. Each node remains in primary requests after compaction and
orients summary refinement; the summarizer doesn't judge the proposal or
delivery. No runtime detector counts rereads or compactions to trigger a
write or end either review.

Compaction can lose decisive details without reopening or clearing the draft.
If progress is unclear, the reviewer first recovers the effective assessment
with `read` on `record:///design-review.md?card=<id>` for design or
`record:///review.md?card=<id>` for acceptance before repeating a broad survey.
For more text, `content.next_offset_bytes` supplies `position.byte_offset`
with `position.kind` set to `text`. An accepted `&v=N` URL or
`read_record_version` retrieves accepted history, not those working notes.
Starter or empty text supplies no judgment. Where notes or summaries fall
short, the reviewer returns to authoritative sources for the missing evidence.

There is no draft history or guarantee of recovery across interruption.
Graceful nonacceptance discards written drafts. STOPPED entry goes to Manager,
not back to the interrupted review. For either review, clean entry discards
any open draft but retains accepted backing, not a verdict to reuse, even in
a continuing session. Explicit child-session restart is separate: the old
summary, tail and observations don't carry over, but protected instructions,
applicable recovery or refusal facts and the restart warning still matter.

`correct-result` targets the reported violation. Stale review calls for fresh
inspection and a rewritten clean review even if the cue looks identical.
Other corrections retain valid work. The runtime shares one 16-rearm budget
per node task. More planning sessions and selective evidence retrieval do not
guarantee lower token use, independent judgment or better results.

## Shipped profiles and customization

The default `lean` separates design, challenge, coordination and acceptance.
`classic-typed` supplies staged workflows. Only provisioned `classic-git`
enables native source ownership. Packaging compiles each template independently and checks
that its source and copied prompt trees contain exactly the artifacts selected
by the compiler. Copier tests compare each profile's copied files with its own
source files byte for byte. No cross-profile prompt path or byte equality is
required. The compiler determines the closure, not a union tree or fixed count.
Lean selects seven shared roles and eight project-guidance fragments; other
closures select five and six respectively. All include the shared
operator-policy-overrides fragment and graph-selected process hosts. Fresh
config-absent init materializes the selected closure, marker and YAML last.
Existing-config init preserves all three.

### Project objective assessment

Return to the [Planner handoff](#author-at-the-effective-owner). An approved
project review leads to `assess-completion` in `classic-typed` and
`classic-git`, not in Lean. Their project planning and
recovery hosts (`plan` and `recover`, or `specialized-plan` and
`specialized-recover` on typed graphs) can request review directly. Neither
node can finish the project. Only assessment can.

In `classic-typed`, the Planner compares the accepted brief with delivered
owner context, current status, children and applicable evidence. A descendant's
DONE points to work worth checking; it isn't a verdict on the project.
The handoff can lose detail during compaction, so immutable links help locate
needed records. Missing disposable logs alone don't reopen settled work on
unchanged inputs. Changed inputs call for reassessment of affected evidence.

| What the assessment establishes | Decision |
| --- | --- |
| A deliverable, finding, objective or known descendant state still needs work | Record the gap in `status.md` and return actionable work via `replan`. Assessment doesn't dispatch children or need a review to replan. |
| The whole objective appears met and the subtree eligible, but required approval is missing or no longer applicable | `admit_review`. Prior evidence can still support its merits without supplying a new verdict. |
| Current evidence covers the finite objective and no finding, continuing obligation or required independent judgment remains | `complete_direct` promotes the Planner's assessment. |
| All obligations are resolved and the latest accepted project review in this activation is still applicable and approved | `complete_reviewed` promotes that review. An earlier approval can't replace a superseding revision verdict. |
| An external choice prevents all further admissible progress | `blocked` identifies the decision and what was accomplished. Conclusive failure instead uses `failed`. |

Both completion paths require an eligible subtree and export the assessment's
accepted `status.md`. Reviewed closure cites the immutable review URL.
STOPPED enters recovery from current facts, not a saved verdict. The goal's
notification route is separate. For installations retaining an older project
node, see [participating identity changes](../runbook/state-adoption.md#participating-identity-changes).

### Project-specific guidance hooks

Each shipped role directly includes common and matching role guidance. Under
`fragments/_shared/`, Lean adds `project-guidance-manager.md` and
`project-guidance-design-reviewer.md` to the six files below. The Manager hook
reaches delegation and delivery, the Planner hook design, and the Reviewer
hook acceptance rather than design review:

| File | Default body |
| --- | --- |
| `project-guidance-common.md` | `No additional project-specific guidance is configured in this file.` |
| `project-guidance-planner.md` | `No additional project-specific Planner guidance is configured in this file.` |
| `project-guidance-executor.md` | `No additional project-specific Executor guidance is configured in this file.` |
| `project-guidance-reviewer.md` | Lean: `No additional Acceptance Reviewer guidance is configured in this file.` Other profiles: `No additional project-specific Reviewer guidance is configured in this file.` |
| `project-guidance-analyst.md` | `No additional project-specific Analyst guidance is configured in this file.` |
| `project-guidance-oversight.md` | Lean: `No additional Oversight guidance is configured in this file.` Other profiles: `No additional project-specific Oversight guidance is configured in this file.` |

Common reaches only hosts retaining that include; subsets use matching role files.
Specialized fragments replace shared text, and full custom roles may omit hooks.
Fragments are trusted prompt syntax under the host policy, not opaque Markdown.

## Loaded configuration and installed adoption

Prompt selection/compilation happens when an artifact is built for startup or
offline candidate validation. Runtime consumes that immutable artifact. Reconfigure
validates and publishes next-start YAML with `requires_restart:true`; it does not
install new workflows or reread prompt files into the running process.

Existing-config init, Run, Pause/Resume and browser refresh do not upgrade prompts.
The [adoption procedure](../runbook/state-adoption.md#selected-configuration-and-prompts)
covers temporary workarounds, still-effective task directions, the separately
provisioned Analyst skill and verification of the selected composition.
An authorized installed change stops the service, reconciles actual selected
materialized/custom hosts and fragments while preserving project guidance, and
starts a genuinely new process. Prompt-only same-contract content adoption needs
no generated reset; whole-release participating-identity/durable differences are
separate blockers requiring their own authorized procedure. The non-native bundled
default closure is Lean, not a search across profiles. Hand-authored
inputs relying on omitted maps or fallback can resolve differently or fail under a
new release; this does not establish safe retained-state adoption. Removed path/key forms are never
read, moved or normalized. Source completion authorizes no installed operation.

## Source map

| Source | Ownership |
| --- | --- |
| `src/runtime/card-process/card-process-config.ts` | Exact selection, structural compilation, eager process text, retained record-context tokens. |
| `src/utils/prompt-api.ts` | Tokenization, host policy, one-level includes, opaque rendering and loaded role registry. |
| `src/runtime/actors/agent-executor.ts` | Selected card-node preparation, transition/correction and real conversation/tool lifecycle. |
| `src/runtime/actors/node-execution.ts` | Shared record entry/acceptance, typed inputs and action/agent split. |
| `src/runtime/records/bootstrap-context.ts` | Same-read bootstrap/conditional record supplier. |
| `src/runtime/records/record-prompt-content.ts` | Selection line, ordinary and write-reference rendering, encoded excerpt construction and disclosure. |
| `src/runtime/actors/context/record-projection.ts` | Exact ordinary rerender, visible write proof and current accepted-data supplements. |
| `src/runtime/actors/context/composition-projector.ts` | Shared row selection; direct primary messages and provenance boundary, or newly covered refine source components. |
| `src/contracts/conversation-validation.ts` | Actual source facts, protection, pairing and coverage. |
| `src/runtime/actors/compaction/refine-accumulator.ts` | Refine instructions, projected source ranges and historical descriptions of superseded facts. |
| `src/runtime/actors/compaction/summarizer.ts` | Summary request assembly from supplied instructions and ordered items, invocation and source-owned attempt evidence. |
| `src/application/read-models/agent-operator-read-model.ts` | Current loaded instructions and exact historical/image inspection. |
| `src/config/system-templates/<name>/prompts/**` | Per-template complete bundled closure. |
| `scripts/copy-system-template-prompts.js` | Compiles each profile, copies its selected prompt files and recompiles the copy to check the output against the source closure. |
