# Durable format changes

## Purpose and evidence limits

This is the maintained source-contract baseline and bounded change record under
[AGENTS Storage Policy](https://github.com/salva/saivage-v3/blob/HEAD/AGENTS.md#durable-format-versioning).
It is not a supported-version matrix, exhaustive retrospective changelog,
deployment inventory, runtime registry, compatibility checker, converter or
operational consent. Current contracts remain owned by the
[specification](../spec/system-specification.md) and
[architecture](./system-architecture.md); procedures remain owned by the
[state-adoption runbook](../runbook/state-adoption.md).

Introduction commits below establish source boundaries, not deployment dates or
installed-state facts. Compare the pinned source and target releases' owning
schemas and semantic consumers, including nested payloads, provenance, layout
and later changes. Equal versions and successful startup do not certify
whole-project or historical compatibility. Absence from this record is not evidence
of compatibility.
Maintain affected baseline/change entries with implementation, recording evidence
and honest unknowns.

Incompatible retained state remains stopped. Adoption requires a matching release
and either a separately consented complete generated-state reset (which loses
generated history) or an explicitly owner-requested
[external offline migration](../runbook/state-adoption.md#explicit-external-offline-migration).
Migration requires stopped exclusion, a successful complete preserved backup and
strict complete validation of an independent candidate. A source change authorizes
neither operation, deployment nor a restart.
Binary-only rollback cannot restore compatibility with incompatible new writes.

## Current source baseline

Paths and owners are relative to `src/` unless they start with `.saivage`. The
[historical entries](#historical-source-contract-entries) retain their own
source-era values; the table is not an installation inventory.

| Durable family | Exact path/owner | Discriminator and selected meaning |
| --- | --- | --- |
| Native Git policy input | Optional YAML `git_workflow`; `schemas/saivage-config.ts`, workflow compiler | Initial `format_version:1`; strict OFF or explicit source/delivery/preservation/correction/review declarations. The opt-in classic-git bundle supports fresh lifecycle-owned commissioning; no retained-state adoption is available. |
| Card current head / previous slot | Card namespace `card-head.json`, `card-head.prev.json`; `persistence/canonical-card-artifacts.ts`, `card-files.ts` | `format_version:1`, `kind:card-head`; fresh head UUID, ordinary selection and ordered current-only mailbox UUIDs. Previous slot shares this selector contract, not separate numbering. |
| Immutable card history | `card-history/<UUID>.json`; same owners | `format_version:8`, `card-version` / `card-tombstone`; no declared prerequisites or card priority/urgency; strict persisted changed-field vocabulary, title-only metadata updates and history-only `reorder`; required nullable native source facts, runtime source publications and Git-blocked result; qualified action executor and external attribution, predecessor-linked sparse ordinary revisions, no historical queue. |
| Mailbox documents | `mailbox/<UUID>.json`; same owners | `format_version:1`, `kind:card-message`; exact message identity selected by current head, not a queue log. |
| Project notice feed | Lazy `.saivage/agents/project-notices.jsonl`; `persistence/project-notices.ts` | Initial `version:1`, `type:project-notices`; ordered broadcast or per-card deletion rows, one-based sequence across envelopes. |
| Session notice progress | Lazy session `notice-cursor.json`; `persistence/{layout,project-notices}.ts` | Initial `format_version:1`, `kind:notice-cursor`; exact `session_id`, applicable `sequence` and `notice_id`, no previous slot. |
| Record head / previous slot | `records/record-<stem>.json` and injective `.prev.json` sibling; `persistence/canonical-record-artifacts.ts`, `authored-record-files.ts` | `format_version:3`, `kind:record-head`; fresh UUID/mutation revision, current-only baseline0, explicit draft version/target and latest accepted reference. Baseline/draft0/empty is ineligible. |
| Accepted record history | `records/accepted/<UUID>.json`; same owners | `format_version:6`, `kind:accepted-record`; consecutive document versions, immutable body/discriminated card-agent (actual author card), historical agent, external/runtime/action-output author with body-bound output descriptor and target ordinary card provenance. Historical projection has null current head/revision. |
| Record initialization input | Card-type YAML; `schemas/saivage-config.ts`, workflow compiler | `initialization.format_version:1`, `template` plus explicit node `initialize_records`; no old content/trigger input reader. |
| Workflow input | Card-type YAML `workflow`; same owners | `format_version:7`; compiled direct-object authority and reviewed-input applicability, including the reviewed card's accepted configured-bootstrap UUID/version and refusal of same-settlement bootstrap acceptance under an older freshness review, with native correction and typed action/result contracts retained. |
| Agent authority input | Agent YAML `capabilities`; `schemas/agent-capabilities.ts`, workflow compiler | `format_version:3`; singular ordered grants with scoped card/record and workspace clauses; MCP operations interpreted against trusted card/global scope; retired reorder bindings unavailable and old input versions rejected. |
| Operation selection | Explicit compiled definition; `runtime/card-process/operation-contract.ts`, `shell-operation.ts` | `contract_version:1` for `shell.run` and explicitly declared plugin contracts; retained in action results/execution observations, not package/shared-envelope version. |
| Card execution evidence | Lazy `records/executions.jsonl`; `persistence/card-execution-log.ts`, action owner and `runtime/git-workflow.ts` | `version:3`, `type:card-execution`; strict action and native start/process/finish associations. Native step/binding, known effects/selections and exact captures/private-index artifacts; unchanged action meanings. Incomplete is valid, not resumable state; artifacts select mutable source. |
| Conversation index / previous index and ordinary/compacted/restarted genesis | Session `index.json`, `index.prev.json`, selected `versions/<ordinal>-<UUID>.jsonl`; `persistence/canonical-conversation-artifacts.ts`, `conversation-file.ts` | `format_version:17`; exact catalog/source, compaction cutoff/continuation and whole tool turns at coverage boundaries, record facts and card-agent author projections, protected prompts including optional content-policy `show_once`, excerpts and declared structural omission. Restart retains protection and safety facts without coverage. |
| Conversation segment envelope / selected PNGs | Same versions and `images/<UUID>.png`; above owners plus `contracts/{tool-result,image,view-image,conversation-validation}.ts`, `persistence/conversation-image.ts`, `layout.ts` | `version:17`, `type:conversation-segment`; ordered tool declarations and results, strict messages/results with optional content/result policy `show_once` and result `guidance`, nested refusal marker version 3 with private response only (no display copy), process heads with byte and line limits but no certified-prefix check at composition, private context, activation and ordered result-content selection. Raw PNGs use this identified owning descriptor contract, not an independent image envelope/catalog version. |
| App log and session provider evidence | `.saivage/logs/app.jsonl`, session `provider-exchange.jsonl`; `contracts/{app-log,provider-exchange-log}.ts`, `persistence/{app-log,provider-exchange-log,growing-file}.ts` | Both use **shared** `version:2`, `type:rows`, with distinct strict row owners. App log includes event/control/external-receipt rows; provider grammar is unchanged by the attribution bump. Not independently numbered envelopes. |
| Dynamic MCP definitions | `.saivage/config/mcp-servers.json`; `mcp/server-definitions.ts` | `format_version:2`, `type:mcp-server-definitions`; strict `{connection,policy}` map with required controller/exposure, absent means empty, preserved by reset, never autostart/shadow YAML. |
| Operator MCP entry input | YAML `mcpServers.<name>`; `schemas/saivage-config.ts` | Initial per-entry `format_version:1`; transport/lifecycle fields plus a required policy with `controllerCardId` and `exposure` (`card` or `subtree`). Previously unversioned input, not a new label for the dynamic family. |
| Observed definitions | `.saivage/config/observed-collections.json`; `retrieval/collection-definitions.ts` | `format_version:1`, `type:observed-collections`; strict logical names/purposes/kinds/roots and bounded slash patterns. Absent disables retrieval; reset preserves operator input. |
| Private observed native deployment | `.saivage/config/observed-collections-native.json`; same schema owner, `retrieval/xerj-deployment.ts` producer | `format_version:2`, `type:xerj-observed-deployment`; loopback endpoint, canonical executable selection and descriptive release/source, exact model identity and root→`sv-v2-` prefix association. No executable digest, concrete destinations or progress. The fixed raw `xerj.key` contract is unchanged. |
| Lifecycle lock | `.saivage/locks/runtime.lock`; `runtime/lock.ts` | `format_version:1`; exceptional lifecycle exclusion, outside generated-root replacement. |
| Private failed-provider diagnostics | `.saivage/diagnostics/failed-provider-requests/<activation-UUID>/<diagnostic-UUID>.json`; `agents/failed-provider-request-diagnostics.ts` | `format_version:7`, `kind:failed-provider-request-diagnostic`, `privacy_policy:failed-provider-request-privacy-5`; retained structural strings protect the exact active credential, with one `counts.text_redactions` increment per changed slot. Native image omission and result/metadata projection remain. Opt-in finite private observation, no retained runtime reader/index. |

`project-identity.ts` consumes `projectConfigSchema` without a dedicated format
discriminator. YAML/other operator inputs, raw work/process bytes and required
directories are not assigned invented versions or certified by this table. Files
current/history wrappers are projections, not durable families. Existing unversioned
inputs are not retrofitted.

## Find historical source evidence

| Family or adoption question | Evidence |
| --- | --- |
| Project broadcasts and deletion summaries | [Notice feed and session progress](#notice-feed-and-session-progress). |
| Unversioned operator YAML | [Project descendant delivery](#project-descendant-delivery); [route reasoning effort](#route-reasoning-effort). |
| Fresh profile selection | [Lean default and retired selectors](#selected-profiles-and-graphs); [original Lean addition](#fresh-lean-selection). |
| Conversation index, retained rows and images | [Child conversation restart 16→17](#child-conversation-restart); [ordered tool turns 15→16](#ordered-tool-turns); [optional fields at 15](#conversation-15-retained-optional-extension); [private refusal evidence 14→15](#private-refusal-evidence-cutover); [retained results and projection 13→14](#source-owned-projection-and-retained-conversation-cutover); [record and activation evidence](#explicit-activation-and-record-context-2026-10-13); [summary maintenance 6→7](#loss-tolerant-summary-maintenance-2026-10-10); [single-image 4→5](#conversation-image-results-cutover) and [ordered content 5→6](#known-incompatible-changes). |
| Card/record history, authorship and action evidence | [Declared card prerequisite removal 7→8](#declared-card-prerequisite-removal-2026-12-02); [Priority/urgency removal](#card-priority-and-urgency-removal); [direct-object authority](#configured-direct-object-authority); [external attribution](#external-analyst-operation-attribution-2026-10-20); [action output](#generalized-action-output-cutover); [record document 0](#record-document-0-and-selected-node-templates-2026-10-18); [native Git policy and related families](#native-git-policy-input-cutover). |
| Workflow and inputs | [Sibling reorder retirement](#sibling-reorder-retirement); [own-assignment review](#own-assignment-review-applicability); [literal protection keys](#literal-authored-protection-keys-workflow-2-to-3-2026-10-21); [reached-node identity](#main-planner-completion-no-family-format-bump-incompatible-reached-node-identity-adoption-2026-10-20); [scoped MCP](#scoped-dynamic-mcp-cutover); [quality bindings](#quality-tool-binding-input-introduction); [observed inputs](#observed-source-input-introduction). |
| Private provider captures | [Introduction](#historical-introduction-private-failed-provider-diagnostic-family-2026-10-09); [protocol privacy](#protocol-owned-failed-provider-diagnostic-privacy-f-01-2026-10-09); [structural strings](#private-failed-provider-diagnostic-structural-strings-r03-05). |
| Work path continuity and retention | [Shell area and WORK-01](#card-workspace-pathname-adoption); [optional work GC](#work-gc-retention-and-loss). |
| Pre-policy equal-number incompatibilities and unknown boundaries | [Known incompatible changes](#known-incompatible-changes), including the head and shared-envelope incompatibilities and the unestablished producer/inline-result versions. |

## Historical source-contract entries

Each entry describes its named source boundary. “Unchanged” compares that
entry's source and target, not its historical value to the current table.

### Terminal promotion enforcement

Relative to `96bf3e0c`, workflow `format_version: 7` is unchanged.
`validateCardTypeTopology` in `src/runtime/card-process/card-process-config.ts`
now enforces the existing predecessor rule by rejecting `latest_node` references
to the terminal source itself, even on a cycle. Each path search also shares
one visited set across branches. Neither correction changes the shape or
meaning of conforming declarations or generated results. No migration of
conforming state or unreleased-cutover exception is needed.

`tests/runtime/card-process/card-process-config.test.ts` covers self-references,
shared paths and pending alternatives; `tests/runtime/card-process/workflow-action-compilation.test.ts`
covers an expanded action case. `tests/runtime/actors/project-completion.test.ts`
checks current assessment selection after replanning. Equal versions do not
establish compatibility: formerly admitted custom self-references now block
compilation. See [workflow reference checks](../runbook/state-adoption.md#check-workflow-and-prompt-references).

### Notice feed and session progress

Relative to `6852e0c2`, `persistence/project-notices.ts` introduces two
independent lazy families at 1, not the shared `type:rows` version 2.
`workspace/work-garbage-collector.ts` publishes confirmed losses and
`runtime/actors/llm-actor.ts` selects notices and advances session progress.
Both files may be absent. Existing card/mailbox, conversation/index/compaction,
app-log and provider evidence bytes and meanings are unchanged. No existing
discriminator bump or conversion follows from this feature.

Preserve the feed and session positions together. Conversation rollback
does not rewind progress; card discard can cause repeat presentation.
Older code cannot be relied on to deliver or protect these files. See
[notice state adoption](../runbook/state-adoption.md#project-notice-state).
This source comparison establishes no installed release or deployment date.

### Child conversation restart

Relative to `f70cf457`, `CONVERSATION_FORMAT_VERSION` in
`src/persistence/canonical-conversation-artifacts.ts` advances **16→17**
for both index slots (including empty catalogs), every genesis `format_version`
and every segment envelope `version`, including history. This applies to all
projects, even without the tool. Deployment applicability is unknown.

`src/persistence/conversation-file.ts` publishes a `restarted` successor only
for a non-root card session. Its first envelope holds `restarted_segment_genesis`
alone, linked to the immediate source version and filename.
`src/contracts/conversation-validation.ts` derives retained protected prompts
and latest recovery/refusal facts, with no record observations, summary,
continuation or copied tail. The session ordinal advances independently of
format. PNGs still use the conversation descriptor. Refusal marker 3,
capabilities 3 and workflow 7 are unchanged; the Lean Manager grant and prompt
are selected inputs.

Keep older or mixed state stopped. Follow the [current conversation cutover](../runbook/state-adoption.md#current-conversation-cutover)
for separately authorized offline migration or destructive reset. No automatic
conversion, fabricated historical restart or binary-only downgrade.

### Ordered tool turns

Relative to `bf364d4a`, `src/persistence/canonical-conversation-artifacts.ts`
advances conversation **15→16** on both index slots (including empty catalogs),
both genesis kinds and every segment envelope. Installed applicability is unknown.
No other family changes. Segment ordinals, selected PNG ownership and refusal
marker version 3 are unchanged.

`src/schemas/context-policy.ts` requires `batch_size` on each call outside
the template hash. `src/contracts/conversation-validation.ts` and
`src/persistence/conversation-file.ts` require all 1–16 calls for one input in
one envelope, then contiguous results in call order, with matching zero-based
`block_index`. `src/contracts/responses-conversation.ts` replaces private
`projection_message_id` with ordered `projection_message_ids` for the one text
row or all calls immediately following in that envelope. Coverage cannot split
the turn. Only EOF after a complete declaration and a possibly empty result
prefix can leave calls outstanding. `src/runtime/actors/conversation-recovery.ts`
and `llm-delivery-log.ts` preserve that prefix and close only the missing suffix
in one ordered append of uncertainty failures, without replay, at authorized
recovery or actual use.

Even singleton-only format 15 needs the [conversation cutover](../runbook/state-adoption.md#current-conversation-cutover):
separately authorized matching offline migration or destructive reset, never
mixed readers or binary-only rollback after format 16 writes.

### Sibling reorder retirement

Against source baseline `92899637252cbcaa08eca1809e448b947f8c3fea`, only
agent YAML `capabilities.format_version` advances **2→3**. The shared producer
(`src/config/system-templates/classic-shared.ts`), strict input schema
(`src/schemas/agent-capabilities.ts`), runtime tool catalog
(`src/tools/runtime-tool-catalog.ts`) and node and global projections
(`src/runtime/card-process/compiled-graphs-projection.ts`) reflect the narrowed
authority: neither Planner nor Analyst can bind `reorder_child`. Dynamic MCP
definitions remain format 2; workflow input is unchanged.

Card history stays format 8 and card selectors stay format 1. The canonical
transition validator rejects live `reorder` publication but still strictly
validates retained transitions with that kind. `child_membership` remains link
chronology; `active_child_order` preserves the full selected sequence, including
tombstones. The live hierarchy filters the sequence and new links append to both
arrays. Retained conversation format 15 and the shared app log version 2 keep
historical tool calls, results and audit/receipt names as evidence, not dispatch
authority. This change requires no retained-card, conversation or log rewrite.

Installed applicability is unknown. Existing selected YAML, including any
selected override, needs format 3, retired grant members removed, and now-empty
grants removed. The unversioned `--analyst-mcp-tools` input in `external` or `both`
separately requires an explicit, supported nonempty selection; even a stale
singleton is not replaced. Existing-config init does not upgrade the inputs,
and reset does not fix them. See
[capability input adoption](../runbook/state-adoption.md#current-agent-capability-input-cutover)
for release pairing. Rollback requires a matching release and matching inputs
and restores the reorder capability.

### Declared card prerequisite removal (2026-12-02)

Compared with source baseline `265ab444b511c510d49c279ae0d87d6d917791a3`,
immutable card history advances **`format_version` 7→8** in
`persistence/canonical-card-artifacts.ts`. The strict `card-version.card` and
`card-tombstone.final_card` payloads omit `depends_on`; the persisted
`change.changed_fields` vocabulary in `schemas/card-version-change.ts` rejects
the removed name. `persistence/card-files.ts` publishes the same format for
initial project/child, ordinary updates, tombstone and synthetic repair artifacts,
and strictly consumes it for current and reached historical selections. Work GC
checks the discriminator in its narrower current-selection projection. Files
immutable wrappers reflect format 8; the live `card-current` wrapper is versionless.

Card head/previous slot 1, mailbox 1, workflow 7, record-head 3/accepted-record 6
and execution evidence 3 are unchanged; record and execution provenance retain
their meanings. Conversation 15 retains recorded arguments, results and hashes
as past evidence, not inputs revalidated under the current create contract.

Format 7 fails at consumption even for empty declarations. An unsupported
recognizable card artifact refuses exact repair before any proposal, including
discard; repair does not look for another slot after that refusal. Installed
applicability is unknown. See [current card history adoption](../runbook/state-adoption.md#current-card-history-cutover)
for the separate reset or external offline migration decision, including the
fidelity decision for historical declarations and enforcement. No automatic
conversion or binary-only rollback over format-8 writes is supported.

### Future Webfetch text results (R03-16)

Compared with source parent `b26e11edca2111fd95bd2d5bd75105a88e3f746e`,
`src/tools/web-tools.ts` and `src/contracts/webfetch.ts` remove
`redacted_text_utf8_bytes` from newly produced successful no-save text results.
`fetched_text_utf8_bytes` remains the total for the full normalized retained text.
Result envelopes, save receipts and body-free audit receipts are unchanged.

This changes future recorded tool-result bytes, not the retained format or its
interpretation. Strict conversation validation in
`src/contracts/conversation-validation.ts` validates generic `ToolResult` content,
not the current Webfetch data schema. The composition projector retains the
recorded Webfetch result content, and historical outbound projection preserves
the recorded count fields and values. At R03-16, `src/persistence/work-gc-protection.ts`
treated executed cardwork save addresses as required references, not text coverage
counts. Existing rows are not normalized, reinterpreted or rewritten; this
change alone needs no discriminator change, conversion or compatibility path.
Installed applicability is unknown.

Current work GC treats each save address as advisory. This changes only
selection and refusal during collection, not retained row shapes, address
meaning, ordinary interpretation or publication. No discriminator bump is needed.
No compatibility reader, adoption step or migration is required. A source revert must
also revert the coordinated policy, tests and documentation; it cannot
recover deleted files.

### Conversation 15 retained: optional extension

At implementation parent `d6114df60d185c69bfbdb90a89e1abafae7a1189`,
`schemas/context-policy.ts` excluded `show_once` from both strict `content`
and `tool_result` policies. `contracts/conversation-validation.ts` consumed
both strict `ToolResultSchema` branches in `contracts/tool-result.ts`, neither
allowing top-level `guidance`. `utils/prompt-api.ts` rejected the directive
as an unknown placeholder. No valid input at those locations changes meaning.
Nested data, arguments and literal stored text remain data.

The same strict format now permits `context_policy.show_once` spans over
direct text or decoded tool `guidance`, and optional nonempty `guidance` on
success or failure. Absence means no marks or no additional prose respectively.
`schemas/validators.ts` still binds the exact stored result string, not a
reserialization. Full guidance enters new result and observational commitments;
spans do not. Template and independent locator commitments are unchanged.
`schemas/context-compaction.ts` embeds the same messages in protected entries;
successor comparison includes their complete policies, including absence.
No prior hash, selection, index (even empty), genesis, suffix or image needs
conversion or republication. There is no stored visibility history.

This source comparison establishes neither deployment nor unreleased status.
Older strict consumers can reject new fields despite the shared 15, and older
compilers can reject newly selected directives. See
[selected configuration and prompts](../runbook/state-adoption.md#selected-configuration-and-prompts)
before considering a revert.

### Private refusal evidence cutover

Compared with source parent `85c3baa3cd973e8628c2a07350709729f7dcce06`,
conversation advances **14→15**: `format_version` on the current and previous
indexes and ordinary/compacted genesis, and `version` on segment envelopes.
`persistence/canonical-conversation-artifacts.ts` owns the shared discriminator;
`persistence/conversation-file.ts` consumes and publishes the corresponding
selections. `schemas/content-policy.ts` advances the strict nested marker
**2→3**. It retains the exact parser-selected second refusal response (empty
under image suppression) with its type, source input and candidate, and removes
`public_response_override`. The public conversation projection is separate
metadata, not a versioned marker or a response copy.

This target keeps the format-14 retained process-result interpretation.
Index identities, segment ordinals, selected PNGs and compaction facts keep their
meaning.
New refusal exchange diagnostics are selected at classification; the exchange
schema and historical exchange rows are not rewritten.

Earlier or mixed conversation selections are rejected, not converted. In a
separately authorized offline cutover, version-1 and version-2 markers can in
principle carry their exact private response and actual identities forward. That
does not establish byte equivalence, whole-release compatibility, or consent to
lose historical display content. Installed applicability is unknown. There is
no binary-only rollback after format 15 writes. See
[current conversation adoption](../runbook/state-adoption.md#current-conversation-cutover).

### Source-owned projection and retained conversation cutover

Historical source boundary (conversation **13→14** and private diagnostic **4→5**,
not the current conversation cutover).

Compared with source parent `b8a444b649df7611680b3dbd84c482dd2a8a0593`,
conversation moves **13→14**: `format_version` on the current and previous
indexes and ordinary/compacted genesis, and `version` on segment envelopes.
`schemas/content-policy.ts` advances the nested refusal marker **1→2**: it keeps
the exact selected second response and requires a nullable, attempt-computed
`public_response_override`. Older marker bytes cannot establish identical
private and public views. Independently, retained process results no longer require
a certified text prefix. `tools/process-provider.ts` produces scalar-safe head cuts;
retained admission does not certify scalar safety. `contracts/process-result-validation.ts`
still checks the result schema (including head byte and line limits), the settled
envelope byte limit and settlement equality. `runtime/actors/context/composition-projector.ts`
revalidates those retained results at primary composition, so this change is not just display.

`persistence/{canonical-conversation-artifacts,conversation-file}.ts` own strict
current/indexed consumption and publication. The previous slot shares the
same index discriminator. GC keeps its bounded current projection; repair
keeps exact previous-slot and indexed-predecessor selection. Neither adapts old
formats, broadens traversal or changes tail/publication-uncertainty rules.
Selection IDs, segment ordinals and selected PNG bytes retain their meaning.

Separately, private `failed-provider-request-diagnostic` publications move
**4→5** and **`failed-provider-request-privacy-2`→`failed-provider-request-privacy-3`**
at `agents/failed-provider-request-diagnostics.ts`. The retained dispatch body's
projection now covers native settled result/metadata encodings with separate
reencoding and omission counts, alongside existing argument slots and explicit
private facts. `exact`, `reencoded`, `redacted` and `omitted` distinguish
byte identity, serialization-only change, retained privacy change and no
stored body. Older private captures remain untouched and unconsumed.

Ordinary prose and presentation changes do not introduce another retained
contract change. Old or mixed conversation selections remain a stopped blocker;
installed applicability is unknown.

### Work GC retention and loss

The retention projection introduced after source parent
`8b90171c622ed0cf3d354a2f4fe70233e6b1ed1a` uses necessary current selections,
card compaction horizons and source-aware shell exclusions, not a history audit.
Its owners are `persistence/current-generated-graph.ts`, its owner-local
projections and `workspace/work-garbage-collector.ts`.
Earlier collector revisions validated complete required canonical history: source
parent `678b8bff375306a94866409d5672f075deeaec4b` precedes current-only retention
and `8626d6e16088edd04b4e777b8b2d5d60e13da503` precedes the restriction on
blanket advisory protection through administrative roots. GC-11 examined
`8bd16f7080d74fe852a2e214fa156c7c220ea35a`; it further restricts advisory marks to
concrete work in a specific card, so global stash and capture URLs alone no
longer protect their bytes. The collector, canonical inspector and preview/delete
fixtures distinguish selection and retention from deletion.

The multiline-quotation correction, from source parent
`6bccc822cbc0baa4026e84919d4e052b66e4e17e`, treats decoded CR/LF quotations as
text for nested inference rather than a single path (incident `5cda26a1`).
Exact structured paths, including newline-bearing filenames, are unchanged.
The earlier heuristic change from `3c7fd8c35ba87a2280ec015a5b3a356da4c888c2`
(incident `ab2e1923`) reduced overbroad prose guesses but can miss genuine
filenames. These incidents evidence inference behavior, not live reclaimability.

These are changes to optional collection, not the grammar or meaning of
canonical selections. They require no discriminator bump or conversion.
Separately authorized deletion can irreversibly lose needed work, including
historical-only, shell-only or old-mtime files; reverting the collector does not
recover them. Installed applicability is unknown.

GC-12 examined `023bce1c2971c7cf7662df9ec8d2f17e6c6eb474`. It narrows optional
selection, not inventory or reference marking. `readWorkGcCard` projects the
existing `artifact.card.lifecycle.status`; `inspectWorkGcCanonicalState` pairs
it with the card horizon. `collectWorkGarbage` selects only eligible files on
reached live `done` or `cancelled` cards, including `project`. Global work is
excluded regardless of marks. No durable shape or interpretation changes, so
no discriminator bump or conversion is required. This is a source comparison,
not evidence of an installed release.

### Future child activation results

Child activation result formatting from actual implementation source parent
`f6d93ccccf0058797f037151c37fdb6d488754d1` removes the outer summary only
from newly produced normal done/failed/blocked tool data; the full typed result
and its nested summary remain. Cancelled/stopped results retain their outer
summary. Settlement redacts and serializes the new result into durable conversation
content with its hash, so this is a change to future recorded bytes.

There is no retained-interpretation change or discriminator bump for this change:
`contracts/tool-result.ts` treats data as opaque, and
`contracts/conversation-validation.ts` validates the envelope rather than a
historical activation-data schema. `runtime/actors/context/composition-projector.ts`
retains activation result content; its specialized result interpretation is for
process tools. Generic historical outbound projection preserves the historical
fields subject to ordinary redaction. `persistence/work-gc-protection.ts` yields
result data as semantic content, including the unchanged nested narrative and
references. No strict historical activation-data consumer was found. Retained
rows, hashes, selection and meaning are not rewritten; this change alone requires
no migration. Offline regression fixtures exercise historical primary and
summarizer projection and a waiting parent's continuation with persisted content
and hash. This is source evidence, not an installation compatibility assertion.

### Own-assignment review applicability

Source boundary: 2026-11-11.

Compared with implementation parent `678c0536487d65a9adda1a4e78a335cbbbb9a995`,
workflow advances **format_version 6→7** in `schemas/saivage-config.ts` and all
six bundled profile producers (derived profiles share the owning declarations).
The semantic cutover adds the reviewed card's configured accepted bootstrap
card/name/immutable UUID/version to the existing activation-local review snapshot.
Current review and later latest-node freshness-review promotion compare that tuple;
terminal promotion also refuses a bootstrap draft that the settlement would accept
through required or written non-required records. No new durable payload or family,
grant restriction, graph edge, history rewrite or global invalidation is introduced.
Direct/current outcomes and legitimate self authorship remain supported.

Evidence: owner comparisons in `runtime/actors/agent-executor.ts`, at-use close-intent
guard in `node-execution.ts`, strict schema/profile tests, and real compiled classic
paused-Analyst/nonterminal-self/same-settlement-self regression fixtures. Pre-fix
all three promoted review A after accepting B; current fixtures refuse before effects
and complete only after ordinary nonterminal acceptance and fresh review B.

Installed applicability is unknown; this is a fresh bump, not assumed
unreleased reuse. Workflow6 remains a stopped input blocker. Historical results
remain factual past outcomes.

### Card priority and urgency removal

Source boundary: 2026-11-11.

Compared with implementation parent `887ecd07a69e5f5fc84d9bb86296e8c6aac9a813`,
ordinary `card-version` and `card-tombstone` advance **format_version 6→7** in
`persistence/canonical-card-artifacts.ts`. Both embed the strict card payload
(`card` / `final_card`): required `priority` and `urgency` are removed, as are their
legal metadata-update fields. `card-files.ts` synchronizes initial project/child,
synthetic repair, ordinary and tombstone publications. Strict current/history
consumers reject format6 and format7 bodies or changes containing the removed
fields. Evidence is the parent/current owner schemas, publishers, title-only
lifecycle grammar and matching Files historical wrapper projections (6→7).
Current `card-current` remains versionless; Files wrappers are not a durable family.

The card head and previous slot still select history without embedding the card.
Accepted-record `card_history:{entry_id,version}` provenance keeps its meaning.
Conversation **13** preserves opaque historical tool arguments and results without
revalidating them against the new card/input schemas or rewriting them.

Deployed applicability of source6 is unknown: this is a fresh affected-family bump,
not an assumed undeployed cutover. Retained installations need a matching release
and separately authorized adoption: explicitly requested external offline migration
under the full gates, or separately consented destructive reset. Historical
priority-only updates may require a migration-specific fidelity decision; this
change neither drops/relabels them nor supplies conversion/normalization. Old/mixed
state stays a stopped blocker and binary-only rollback over format7 writes is
unsupported. Reconcile selected materialized Planner hosts with title-only edits;
source completion updates no installed custom host. Provider priority, notification
urgency, sibling ordering and explicit activation remain unchanged. No deployment,
migration, reset or installed-history fidelity is claimed or authorized here.

### Card workspace pathname adoption

Card command shell-area guidance from actual implementation source parent
`ffda83d1a0c8a400ba6d07f79f404b85b7cc8c7c` adds the pure `cardShellWorkRoot`
accessor and card-only `run_command` lazy creation/environment locator for the
already legal ordinary `.saivage/work/cards/<card-id>/shell` child. Existing shell
contents, scoped URLs and concrete-subtree GC interpretation are unchanged.
Absence is not an old-format signal, and this change alone requires no conversion
or relocation. The layout and tool owners and process/collector regressions
evidence the boundary. Runtime/tool help and selected materialized Executor hosts
need matching adoption; source changes do not replace custom hosts. Installed
applicability is unknown.

WORK-01 card workspace addresses and pathname adoption, from actual
implementation parent `9533839d5a3ab8ef123196464439f41e18f733a5`: card
`run_command` lazily creates ordinary `public` and `repos` work children and
sets both `SAIVAGE_CARD_SHELL_ROOT` and `SAIVAGE_CARD_PUBLIC_ROOT` to `public`.
Bound workspace tools admit exact `cardwork:///` addresses and GC recognizes
them as exact references.
The areas are not required initialized state. No existing durable family
discriminator changes: strict retained history, accepted-record authorship,
selectors and the compiled `shell.run` operation contract remain unchanged.
There is no unreleased-cutover exception or claim of compatibility between
releases based on equal version numbers.

Historical issue evidence: JSQLite2 Brief 27, `card-t-d`, on installed source
`63baa18a`, recorded a command-directed checkout under `cards/card-t-d/shell`
and subsequent managed edit refusal at the internal-state gate. This is
historical evidence, not a current deployment observation. Source evidence for
the change is in the layout and command owners, the shared address codec and
its VFS/GC consumers, and the focused process and bound checkout edit witnesses.
Installed applicability is unknown. Old native path continuity can still need
[external pathname adoption](../runbook/state-adoption.md#card-workspace-pathname-adoption)
despite unchanged discriminators. The new runtime does not convert old paths;
source completion authorizes neither conversion nor deployment.

### Future Analyst Start observations

Source parent `e0209bfb5412de834e8d56525ce44fc018e96d88` precedes changed
Supervisor admission and new refusal data. `ToolResultSchema.data` remains
opaque; historical projection tests preserve old Start successes and failures
and leave unknown effects unknown. This change alone requires no conversion.

### Project descendant delivery

Relative to `0ef2774dd71569e7f3980ab98ce6486e58ac8299`,
`src/schemas/saivage-config.ts` adds optional
`agents.<name>.project_descendant_delivery: on_demand` to unversioned
operator YAML for card agents. Omission retains inventory delivery. This
changes future message text in the existing user envelope, not the shape or
meaning of workflow 7, capabilities 3 or conversation 15. No new family or
retained-input migration is needed. Earlier inventories can remain visible.
Older strict readers reject the key; see
[selection and rollback](../runbook/state-adoption.md#selected-configuration-and-prompts).

### Route reasoning effort

Relative to `7450aa74`, `src/schemas/saivage-config.ts` adds optional
`models.routes.<name>.reasoning_effort` to unversioned operator YAML. Existing
inputs need no conversion. Generated state, exchange evidence and versioned
workflow contracts are unchanged. The older strict schema rejects the key;
before a separately authorized rollback, omit it from the stopped installation's
input and match server and web assets. Reverting code cannot undo provider costs,
published history or prior startup effects.

### Selected profiles and graphs

Relative to `c97dceb6e77311417d882af60ed8390862568617`, bundled Lean changes
`design-review.edges.revise` from `plan` to `manage` for `project` and `goal`.
`approved` still targets `manage`. The role and process instructions distinguish
redesign from required delivery checks and carry those checks through management,
execution and acceptance. See `src/config/system-templates/lean/template.ts`
and its sibling `prompts/`, `tests/config/lean.test.ts` for graph expectations
and `tests/cli/init-provisioning.test.ts` for retained explicit selections.

**No format bump or migration for this change.** Workflow format 7 already
expresses both graphs. Neither the schema nor the interpretation of a retained
declaration changes. Participants, Markdown record contracts, conversations,
selection and publication are unchanged. This relies on no unreleased-cutover
exception and establishes no installed version. Compare both effective graphs
and prompts before adoption; earlier judgments retain their original basis.

Relative to `6b998a8cfb19895efc4bb31462d4dffa1213fb1a`,
`src/config/system-templates/registry.ts` selects `lean` by default and retains
`classic-typed` and provisioned `classic-git`. It retires `classic`, `paad-typed`,
`newloop` and `newloop2`. The registry and init-provisioning tests cover source
selection, not installations. Omission still selects the release default.
The values change, not the meaning of stored declarations, provenance or events.
Workflow 7, capabilities 3, record initialization 1 and native policy 1 already
express the retained choices. Card and record selection, authorship, conversation
and index formats and execution evidence are unchanged. No discriminator bump
or unreleased-cutover exception applies.

A matching number does not make typed sessions into Lean sessions. Compare
effective graphs, participating identities, records, evidence and local prompts
under [stopped adoption](../runbook/state-adoption.md#selected-configuration-and-prompts).
Neither YAML edits nor a binary rollback convert retained identities. Incompatible
state requires separately authorized external offline migration or separately
consented complete reset. No deployment applicability is established.

#### Historical profiles and attribution

The retired `paad-typed` adaptation credited Curtis “Ovid” Poe's PAAD
(Pushback, Alignment, Architecture, Discipline), specifically the README,
pushback and alignment skills at `Ovid/paad` revision
`0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b`. Its Planner carried the full
upstream MIT notice from `LICENSE` at that revision, covering the upstream
material, not relicensing Saivage. The PAAD course informed original local
wording in `newloop` (v1.24.1, modules 2–4 and 6–9) and `newloop2` (v2.1.0,
November 10, 2026). No retired adaptation moved to a surviving bundle.
The following paths and selections describe their historical revisions only.

The opt-in `newloop` profile, from source parent
`7f009c9ab72f261ce699523bffd90aecbb5cc084`, reused classic-typed's frozen
configuration and workflow/node/agent identities. The registry and compiler
evidenced unchanged contracts, not prompt compliance. Fresh config-absent init
could select `newloop`; existing-config init preserved YAML, prompts and the marker.
With matching classic-typed contracts and identities, prompt-only adoption
requires no migration, but still requires separately authorized stopped
reconciliation and a genuinely new server process. It does not switch the
installed graph or reinterpret recorded strings and results.

`newloop2` fresh-profile addition: original examined/implementation baseline
`a1e890a7611349c110a11c5b489486f57f5c4af2` (November 10, 2026);
continuation/precommit parent `60456369fc0dbebe0ab221fb6bdb8e93175a3da7`.
Legal new graph names use the existing workflow6 input and template marker
contracts, as evidenced by the template, registry/compiler/init/marker consumers
and profile tests. There is no new approval/routing family or retained
interpretation change.

Selection is config-absent fresh init only. Retained node/participant identities
cannot be switched by YAML replacement or init; equal versions do not certify
whole-project adoption. Future identified adoption needs separate source/target
assessment and explicit authorization under existing external offline migration
or separately consented complete reset boundaries. No installed project,
conversion, deployment inventory or target-not-deployed claim is implied.

PRM-04 newloop2 goal return, examined source baseline
`2e5a1b3940ae60798a30013874cff3842b0d2bb1`: the bundled template adds one value
to the existing workflow format-7 `edges` map, `goal`'s
`debt-assessment / ready_to_incorporate → deliver`. The declaration in
`src/config/system-templates/newloop2/template.ts` uses the existing
`src/schemas/saivage-config.ts` grammar without changing the discriminator or
the interpretation of retained configurations. The lifecycle result shape
in `src/schemas/lifecycle.ts`, the existing current-review promotion and export
semantics, and the accepted Markdown format are unchanged. Existing `clear`
events and DONE records are not reinterpreted as evidence of incorporation. The template and
`tests/config/newloop2.test.ts` distinguish the added nonterminal goal outcome
from the unchanged project and terminal paths.

No durable bump or conversion is required for this source change alone. There
is no established installed adoption or unreleased cutover. Upgrading or
reverting the package neither rewrites an installed graph or materialized
prompts nor reverses project effects. Any separately authorized retained use
requires matching selected workflow and effective prompts under the existing
[stopped adoption procedure](../runbook/state-adoption.md#selected-configuration-and-prompts).

#### Fresh Lean selection

Relative to `3ec2a5a71e989f40c479a6d3f292da45f7e6a625`, fresh-only `lean`
in `src/config/system-templates/lean/template.ts` selects existing workflow 7,
capability 3 and record initialization 1 values. The additional named sessions
and Markdown records use existing conversation indexes, record heads and
accepted versions. No retained interpretation changes, new family or version
bump. `tests/config/lean.test.ts` and `tests/cli/init-provisioning.test.ts`
cover declarations and fresh selection, not installed compatibility. Neither
source rollback nor a YAML edit converts retained identities.

### Configured direct-object authority

Source parent
`e1307b9b12a43df80396747af18b33d49457191b`: accepted-record **5→6** adds
`card-agent {agent,card_id}` factual origin, including framework draft close and
child bootstrap creation. Historical `agent` origin stays factual; it is not
normalized to an invented author card. Conversation index/genesis/envelopes
**12→13** admit the strict `card_acceptance` mutation result: closed accepted URL,
exact head UUID/revision and known propagation disposition. Self mutation remains
an open draft; nonself mutation directly accepts any matching record, not just a
bootstrap. Record-head/previous-slot **3 is unchanged**; the selector does not
define accepted authorship. Global OperationAuthor and body-free external audit
receipts are unchanged. Agent capabilities establish format1 and
workflow **5→6** records the authority/review-input semantic cutover. Later review
promotion compares ordinary card selections plus exact configured record tuples;
queue-only card selectors do not invalidate it, while current review still compares
exact current heads. Descendant review inputs include required bootstrap selections
alongside every configured reviewed record, deduplicated; this is not generalized
own-operation freshness. Owners: `agent-capabilities.ts`, `saivage-config.ts`,
`card-process-config.ts`, `agent-executor.ts`, `node-execution.ts`,
`record-author.ts`, `canonical-record-artifacts.ts`,
`authored-record-files.ts`, `record-mutation.ts`, `canonical-conversation-artifacts.ts`
and `conversation-file.ts`, plus the compiled capabilities and review owners.
Installed applicability is **unknown**; no unreleased-sharing exception is claimed.
Old/mixed contracts fail strictly. Matching adoption also requires reconciliation
of selected configuration and materialized prompts.

### Private failed-provider diagnostic structural strings (R03-05)

New `failed-provider-request-diagnostic` publications advance
**`format_version:6→7`** and
**`failed-provider-request-privacy-4`→`failed-provider-request-privacy-5`** together.
The prior pair was introduced at `ecb4b128b7d05ee03a23e4166c2e51d160dbe8f1`.
Evidence for the new contract is the strict schema and producer in
`agents/failed-provider-request-diagnostics.ts`, the retained-slot projection in
`agents/failed-provider-request-projection.ts` and the literal substitution in
`agents/provider-outcome-presentation.ts`. Release and installed applicability
are unknown; no other durable family changes.

The meaning of `stored_body` and `counts.text_redactions` changes without a shape
change. Retained structural strings such as call IDs and protocol tags replace
occurrences of the exact nonempty active credential, or become empty if the
replacement still contains that literal. Each changed slot counts once.
Unmatched strings stay unchanged; affected diagnostic IDs are not guaranteed
correlation keys. The change is capture-only: submitted bytes, actual IDs,
canonical evidence and replay are unchanged. Raw and stored hashes and sizes
still describe the submitted and stored strings respectively; existing fidelity
and size-cap rules still apply.

Only new publications use this pair. Older files remain untouched and can retain
affected values. All captures remain sensitive and excluded from Files. There is
no runtime reader, scan, conversion or cleanup. A source revert changes future
capture policy only; it cannot change retained files. This is a source contract
record, not evidence of installed adoption or authorization to deploy.

### Private failed-provider diagnostic image omissions (R03-06)

New `failed-provider-request-diagnostic` publications advance
**`format_version:5→6`** and
**`failed-provider-request-privacy-3`→`failed-provider-request-privacy-4`** together.
The prior pair was introduced at `9bed89c05fb03e70edf8191dd2ef7c123a6ddc28` and
was present at the approved source baseline `95283ab4050b629e09e56ef6df806751da04e55e`.
Evidence for the new contract is the strict producer in
`agents/failed-provider-request-diagnostics.ts` and the projection in
`agents/failed-provider-request-projection.ts`. Release and installed applicability
are unknown; this change affects no other durable family.

`counts.images` now counts one omission per recognized native image block, without
inspecting descendants. Ordinary member values are recursively projected regardless
of key and may retain sensitive text, including unprefixed base64. Exact
active-credential protection, explicit base64 data-URL substitution and decoding
of owned argument and result slots remain. The meaning of `stored_body` and the
image count change even when the shape does not. Retaining formerly omitted
values can change `body_disposition`, including producing metadata only if the
stored envelope exceeds its cap. Omission counts do not certify safe sharing.

The change applies only to new captures. Files still excludes the private namespace
and its aliases. No runtime reader, index, dual schema, conversion, reconstruction
or cleanup is added; historical captures stay untouched and unconsumed. Values
omitted in older captures cannot be recovered from those captures. A source
revert changes only future captures, not data retained in format-6 files. This
entry neither certifies whole-release compatibility nor authorizes deployment.

<a name="scoped-dynamic-mcp-cutover" id="scoped-dynamic-mcp-cutover"></a>

### Scoped dynamic MCP authority — 2026-11-11

Source parent `c8551d3369fec58d68965bb64d37a046563f2219` has dynamic definitions
format 1 literal connection maps, capabilities format 1 and unversioned operator
MCP entries. This source changes dynamic `format_version:1→2` to required
`servers:{name:{connection,policy}}`, capabilities `format_version:1→2` for the
incompatible card-scope/global-project operation interpretation, and establishes
initial per-entry operator MCP `format_version:1` plus required policy. Evidence:
`mcp/server-definitions.ts`, `schemas/agent-capabilities.ts`, `schemas/saivage-config.ts`,
shared bundled capability producer and strict consumers. Dynamic format 1 originated
in the 2026-10-10 entry (its source parent
`e980b1b14ce859808e469d4e2018e75f142ab30d`); these are fresh owner-local bumps,
not reuse of an asserted undeployed cutover. Installed applicability is **unknown**.

Policy selects a canonical controller and card/subtree exposure. Scope publication
preserves connection identities. Conversation **13** retains opaque tool arguments
and results without revalidating them or assigning fictional missing policy.
Old/mixed inputs fail; reset preserves definitions and is not conversion.

<a name="native-git-policy-input-cutover" id="native-git-policy-input-cutover"></a>

### Native Git policy input spine — 2026-10-25

Source parent `3290426494367cafad7d2dc54c8d442f1caf01c6` had no native Git
policy input. This source cutover introduces strict optional
`git_workflow.format_version:1` in source/effective schemas and detached immutable
declaration compilation. Omission remains OFF; explicit OFF admits no ON fields.
Public projection exposes only version/enabled. ON whole-workflow compilation and
fresh commissioning are integrated through the opt-in classic-git bundle.

The card6, workflow5 and execution3 changes below form the same source cutover.
There is no migration or retained-source adoption;
the [configuration reference](../reference/configuration.md#native-git-policy-declarations)
describes the input and explicit provisioning requirements.

The native preservation owner distinguishes original history C, current published O,
native start N and interrupted HEAD Q. Snapshot S is final eligible source, not a
replay endpoint. The owner publishes it before real-index normalization; index
stages can then be lost even if abort/return fails. This is native target-source
handling, not a durable Saivage phase. See [validation](../validation.md) for
functional qualification and its limits, not evidence of live adoption.

### Native card source facts — 2026-10-25

Source parent `3290426494367cafad7d2dc54c8d442f1caf01c6` selects immutable card5.
This fresh **5→6** bump changes ordinary and tombstone payloads together: required
nullable `git`, discriminated root/child facts, immutable root policy digest,
private/parent selections, base/observed tip, factual candidate/delivery and pending
correction with original B/C/retention and optional Q-parented snapshot. Native N
remains call-local, never a durable phase, approval or resume token. Runtime-only
`git_source` changes and `git-workflow-blocked` terminal results are admitted by the
same strict artifact/history contract. Child creation/synthetic repair start with
null facts; fresh ON root bootstrap publishes completed commissioning facts as
detailed below. Retained tombstones preserve the final facts.

CardService publishes facts synchronously; this API does not grant native source
ownership or adopt unexplained retained source. ON uses explicit provisioning and
the selected native bundle, not a compatibility/adoption path.
The same prospective source cutover now wires actual Supervisor snapshot publication
and repeated return: blocked completed correction can publish verified rewritten O
while retaining original B/C/task and latest Q-parented snapshot. `source_ready`
clears that pending task only through the current correction owner after native
verification and node checks. No new durable continuation or conversation meaning
is introduced; the actual source owner, not saved snapshot metadata, permits return.
Product preparation/delivery now publishes the existing factual candidate and
last-delivery fields through those owners. Accepted source tuples and ordinals
remain call-local in the existing accepted-result map; no durable approval or
additional family change is introduced. Parent/child delivery selections are
separate nontransactional publications before DONE, not a resumable commit record.
The final global file gate consumes the same root binding and parent selection;
its source inspection and frozen global/MCP capability restriction add no durable
admission token, registry, family or discriminator. Explicit commissioning and
bundle eligibility guard ON; these source changes do not authorize retained-state adoption.
This is a new incompatible source contract, not shared undeployed-version reuse.
Retained card5 is rejected,
including OFF projects; deployment requires a separately authorized matching-state
adoption operation, never normalization or migration inside the product.

### Native correction workflow — 2026-10-26

Source parent `3290426494367cafad7d2dc54c8d442f1caf01c6` selects workflow4.
Fresh **4→5** changes compiler interpretation: ON inserts one real configured card
Executor node `git-rebase-correction` into each existing state table, with explicit
`git-correction` purpose, `source_ready`/`blocked`/`failed` results and native-owned
entry/verified-return transitions. Authored exact node and entry/edge/pending/
promotion/review references are rejected ON. OFF retains ordinary same-name nodes
and behavior, but all shipped workflow inputs/fixtures now use5. There is no old
format reader, implicit rewrite, per-node session or second workflow engine.

Conversation12 remains unchanged: the node identifier already satisfies the strict
activation grammar; real named Executor identity/session/caller and marker semantics
are unchanged. Bootstrap, current admission and repair discover/deduplicate this
participant through the same state table. Source-ready is not product approval.
Card6 carries the source facts above; execution3 carries the evidence below.
Runtime compilation/binding now supports eligible ON configurations and the
selectable classic-git bundle; this is not deployment evidence. Adoption of retained workflow4 inputs
requires a separately authorized matching release/input operation, including OFF.

### Native execution evidence — 2026-10-26

Source parent `3290426494367cafad7d2dc54c8d442f1caf01c6` selects execution2.
Fresh **2→3** adds strict logical native start/finish and sequential command
start/finish variants in the same exact
`records/executions.jsonl` family. Native bindings strictly distinguish
`origin:activation` with actual activation, nullable parent and nullable node/ordinal
from `origin:bootstrap` with no activation/parent/node fields. Bootstrap is valid
only for root `commission`; every other native step requires activation origin.
Commission success reports create-only private-ref allocation at the delivery tip,
without leaving delivery checkout, committing or claiming product acceptance.
Native rows carry actual invocation/card identity, step, reported outcome/known effects,
refs/OIDs, source-return observation and exact selected captures/private index.
There is no fabricated operation/provider, source body, resume phase or Git log.
Incomplete attempts remain incomplete, not replay instructions. Existing action
rows keep their meanings under envelope3; old2 is rejected, including OFF projects.
GC marks selected work paths through the existing complete execution consumer;
native Git refs/objects are not work-GC candidates. API/UI discriminate native
from action evidence. Immediate publication uncertainty is fatal, not reportable
native failure. No startup recovery or per-command hook-settlement claim follows.

Bootstrap origin is part of the same native-hybrid source cutover from deployed
`32904264` execution2 to execution3, not reuse of a deployed3. The bootstrap
addition preceded adoption of target3; the source contract introduces both together.
Public ON provisioning and selected bundle closure are implemented. Neither this
source record nor synthetic qualification receipts establish live release adoption.

The initial card6 grammar permits completed native root facts only on the actual
`runtime:bootstrap` project: private branch distinct from delivery, private tip and
base equal delivery tip, and no candidate/correction/last-delivery. Children and
synthetic repair still start with `git:null`. Session preparation and managed
execution3 commissioning precede that first head; no temporary selected root or
new durable phase exists. This is part of the same source cutover, not an
additional deployed-version reuse.

Init's four provisioning options reuse the policy's existing owning field
validators; they do not add durable fields or a family discriminator. Fresh input
compilation before configuration materialization and retained profile/policy
matching change admission, not selected card/workflow/execution shapes. Native
profile registration now uses a provision-required builder and standalone selected
prompt tree. Functional constituent qualification and known aggregate/security
limits are recorded in [validation](../validation.md); compilation is not retained-state
adoption or deployment evidence. Deployment/adoption needs a separately authorized
matching-state operation; no normalization, migration or reset is implemented.

<a name="generalized-action-output-cutover" id="generalized-action-output-cutover"></a>

### Generalized action output — 2026-10-24

Source parent `5f52e186d386fb39549a88433766a88ec8cea348` has workflow3,
accepted4, card4 and execution1. This source cutover freshly increments workflow
**3→4**, accepted records **4→5**, ordinary/tombstone cards **4→5** and execution
envelopes **1→2**. Deployment applicability is unknown; no unreleased-version reuse
is assumed. Owners, producers, current/history readers, templates and fixtures
change together.

Workflow4 replaces `stdout_record` with `output_record` for declared output-capable
actions. A shared qualified-ID grammar permits two or more components and widens
retained lifecycle executor IDs in card5. Accepted5 replaces shell-only authorship
with `action-output`: operation/contract/provider, actual activation/invocation/node/
ordinal, nullable process/leader facts, outcome and source/byte-size/SHA256 matched
against the literal accepted body. Returned text is not native stdout. Execution2
retains the declared output source and exact artifact selection, completed-output
descriptor and actual process/capture associations. Shell contract1 and its native
outcomes/literal stdout semantics remain unchanged.

Optional quality-tool bindings and actual analyzers are separate from this
cutover. Old/mixed input and retained state fail strict consumption;
materialized workflows require deliberate matching adoption. See
[adoption](../runbook/state-adoption.md#generalized-action-output).

### Quality operation initial contracts

The subsequent quality-action integration registers three new explicit contract1
operations (`code-quality.javascript.eslint`, `code-quality.typescript.eslint`,
`code-quality.python.ruff`) under the existing qualified operation owner. Raw UUID
work files are selected by execution2 descriptors and their exact operation contract;
they are not a new canonical family or a global artifact registry. Generic accepted5
output authorship and workflow4 remain unchanged. Optional per-agent quality-tool
binding inputs have their own initial contract below, not execution-family numbering.

### Quality tool binding input introduction

Source parent `82a582d544b320d6ed4f0b8a4362556b3402c87b` had no per-agent quality
binding family. The owning `qualityToolBindingsSchema` introduces optional
`agents.<name>.quality_tools` with required `format_version: 1` and at least one of
`code_quality_javascript_eslint`, `code_quality_typescript_eslint`,
`code_quality_python_ruff`. Each value uses its corresponding strict action config
schema. Unknown keys/versions fail. Each entry requires its matching selected
`tools` name and vice versa; absence grants nothing. The source and effective input
schemas share this contract. Outbound effective configuration omits the entire
section and retains only ordinary selected tool names.

This is a new embedded input, not a retrofit of the unversioned outer config or a
workflow/execution bump. Old binaries reject adopted inputs; adoption requires a
matching release and explicit operator provisioning. No installed adoption,
migration/probing or deployment is implied. Compiled bindings are frozen and used
only by the selected policy agent's optional tools through the shared finite owner.
Tool results remain ordinary opaque conversation data; no new conversation family
or discriminator is introduced.

### Observed source input introduction

Source parent `8bcd8acedecb449ffd9b186afa23358940953a6f` contained neither family.
This source unit introduces the two version1 inputs with strict direct readers,
prepare producer, fixtures and adoption docs. No deployment is claimed. It is
not a rename/migration of the earlier unimplemented projection proposal.
The private descriptor selects fixed raw key encoding: nonblank opaque text≤4096
UTF-8 bytes including one optional final newline, no embedded whitespace/controls.
Generated engine/unit/argv files are derived deployment inputs owned by this
contract, not canonical progress, admission registries or independent families.
Absent definitions disable retrieval; malformed present inputs fail consumption.
Explicit installation/commissioning remains separate. Native indexes/model files/
journals are external-tool state. No existing conversation/card/record/workflow/
shared-envelope meaning changes in this preparation unit; no existing bump.
Tool integration preserves that boundary. See
[adoption](../runbook/observed-collections.md).

The integrated two query tools use existing opaque tool-result data and ordinary
observational settlement. Source references add no canonical record observations,
image/context/provenance fields, conversation rows or app-log kinds. External
operations retain body-free receipts and existing UUID/cancellation ownership.
Historical unknown-tool rendering remains the existing generic path; introducing
named current presenters is not retained-state normalization. Existing family
discriminators are unchanged; complete settlement/provider/compaction validation
is part of source acceptance, not inferred from equal version numbers.

### Private observed native deployment selection — 2026-11-29

Examined source `64765ba39ea481da7ed07590deb1dc1a8474756e` used private
`xerj-observed-deployment` `format_version: 1`, literal native source and binary
digest, and the original instance and root namespaces. XERJ-01 changes this
family to `format_version: 2`: `native` now requires `executable`, nullable
`release` and nullable `source` with at least one provenance value, and rejects
`sha256`. Canonical path and provenance select names rather than verify bytes.
The exact model pin and separate `observed-collections` logical v1 are unchanged.

Source evidence is the strict schema and reader in
`src/retrieval/collection-definitions.ts`, the offline producer in
`src/retrieval/xerj-deployment.ts`, and composition in
`src/retrieval/observed-collections.ts`. Generated `saivage-xerj-v2-` instance
stems and `sv-v2-` root prefixes are disjoint from v1. The current source rejects
private v1 without a compatibility reader, normalization or automatic
regeneration. The generated bundle remains subordinate deployment input;
native engine and watch storage is external, not another Saivage format.

Deployment applicability of v1 is unknown; this record assumes neither an
unreleased cutover nor any installed state. Where adoption is separately authorized,
coordinate matching Saivage, the newly prepared descriptor and bundle, key
binding, an externally qualified build and fresh native engine/watch storage.
Leave old storage untouched. Even an identical path and provenance require a
new bundle and fresh native data base for a different build. Code rollback
alone cannot consume a v2 descriptor or establish native storage compatibility.
See [adoption and reversion](../runbook/observed-collections.md#replacement-and-reversion).

### Codex body-read diagnostics (2026-11-21)

Exact implementation parent `702e0a50850ed1f6d6692f28049a284d623c9476`
has diagnostic format 3. The strict schema and writer in
`agents/failed-provider-request-diagnostics.ts` advance
`kind:failed-provider-request-diagnostic` **`format_version:3→4`**.
The closed `failure_kind` enum adds `body_read_error` for an ordinary rejected
Codex body read, a value the old strict schema does not accept.
`privacy_policy:failed-provider-request-privacy-2`, the request projection and
capture limits are unchanged. Provider exchanges keep their existing error
message/status fields rather than storing the new failure-kind enum.

This is a fresh bump, not an assumed unreleased cutover. Installed versions and
applicability are unknown. Fresh opt-in captures from the new source write only
format 4. Older captures remain untouched, with no runtime reader or index, so
this change alone requires no retained-state migration or reset. Reverting source
only changes future classification and captures; it neither rewrites old
observations nor recovers a failed Run. Source completion authorizes no deployment.

### Literal authored protection keys: workflow 2 to 3 (2026-10-21)

Exact implementation parent: `315d425839ea94a3b69bcf4548c072a05fbcc2ca`.
Card-type `workflow.format_version` advances **2→3**. Source workflow2 expanded
ordinary YAML strings, including durable prompt keys; target workflow3 preserves
the exact parsed `compaction_key` string at lifecycle, correction, record,
direct/conditional route and pending-notification sites. Schema/compiler strictness
and ordinary interpolation elsewhere remain. Owners are `config/env-interpolation.ts`,
`schemas/saivage-config.ts` and the workflow compiler; classic/classic-typed producers
and PAAD's inherited typed configuration now emit3. Explicit2 is rejected.

The introduction `781a340b69533a3ab046cd8a0e7b43ae1d971923` already paired a
categorical no-interpolation promise with a loader that expanded ordinary string
values. This is a historical requirement/implementation mismatch, not a retrospective
bump or evidence of deployed behavior. Deployment applicability is unknown, so this
is a fresh2→3 change, not an assumed unreleased grouping.

Conversation index/genesis/segment remain **12**: stored strings still denote exact
keys, with unchanged latest-equal-key/anonymous retention and provenance. No reader
reinterprets or rewrites old expanded keys; no authored-spelling provenance is invented.
A new literal `${POLICY_KEY}` does not supersede an old `expanded-name` merely
because the source environment once equated them.

Retained explicit workflow2 inputs block the new release, even without substitutions.
Omitting the entire type map still selects current bundled definitions, not old-format
acceptance. Bundled templates declare no environment-generated protection keys;
installed customizations remain unknown. A bare version edit is not a universal
semantic migration: assess source-era effective keys and retained relationships under
[workflow3 adoption](../runbook/state-adoption.md#workflow3-literal-protection-keys).
No continuity/losslessness promise, installed edit, implicit reset or migration follows.
Any needed retained-state transformation requires explicit owner-requested external
offline migration; reset remains separately consented.

### External Analyst operation attribution (2026-10-20)

Exact implementation parent: `575edeb877e58bc0a66fc09c445f37d122d351c4`.
Ordinary/tombstone card artifacts advance **3→4**, including the strict ordinary
creator and update/delete actor contracts. Reserved `external:<principal>` labels
are distinct from configured agent names. Accepted-record artifacts advance
**3→4** with strict `{kind:'external-agent',principal}` authorship. Initial child
bootstrap acceptance carries the actual creator; root bootstrap and explicit repair
remain runtime-authored. Initial bootstrap strict semantic readers admit these
actual authors, never infer them from body text or normalize retained authors.

The **shared provider-evidence/app-log `version/type:rows` envelope advances 1→2**.
Provider row grammar is unchanged; app log additionally admits `surface:mcp`,
external control actors and strict body-free `external_tool_call` settled receipts.
Those receipts are observations, not execution intents, delivery guarantees,
complete history or replay authority. Unknown requested tools use `<unsupported>`;
arguments, bodies, client metadata, exceptions and credentials are absent.

Conversation index/genesis/segment remain **12**: typed record observations
have no author; ordinary card/record tool data
is opaque and successful process results retain their specialized contract.
Normalized call-local PNG bytes are separate from durable ToolResult content;
only actual LLM settlement publishes the existing descriptor-selected PNGs.
External calls create no internal transcript or provider evidence. Current/history,
generated Files, bootstrap and repair consumers use
the same strict owning schemas; no old reader or conversion is provided.

Deployment applicability is unknown; these are fresh bumps, not an unreleased
cutover exception. Old/mixed canonical state blocks. Source completion authorizes
no deployment, configuration adoption, migration, reset, restart or Run. Adoption
requires separately consented complete reset or an explicitly owner-requested
identified-project external offline migration to a pinned matching release under
the full runbook gates. Binary-only downgrade after new publications is unsupported.

### Main Planner completion: no family-format bump; incompatible reached-node identity adoption (2026-10-20)

Exact implementation parent: `c6de78865ef72a19c2f4e75b13365351191cdce1`.
`classic-shared.ts::projectCompletion`, selected by classic and classic-typed
before record-context expansion and by paad-typed's identical typed config,
adds project `assess-completion`, routes candidate direct closure and approved
review there, and removes project `handle-notifications`. Goals retain their
handler. These configured identity/edge choices do not change durable family
grammar or historical interpretation:

- Workflow input **2** already represents named nodes/outcomes, nonterminal edges
  and independent terminal promotion/exports; `card-process-config.ts` compiles
  those declarations without a new grammar or old-graph normalization.
- Ordinary/tombstone card artifacts **3** retain `schemas/lifecycle.ts`'s open
  nonempty string node/outcome and discriminated executor contract. An old DONE
  or report result is not a new objective assessment.
- `NodeExecution` closes each node's required records; `CardProcessActor`
  independently selects promoted result and terminal-source exports. Reviewed
  completion promotes the real Reviewer result while exporting Planner assessment
  status citing immutable review. It neither reauthors review nor rewrites
  historical exports.
- Conversation index/genesis/envelope **12** retain actual node names, prepared
  instructions, handoffs and record observations, not reconstruction from today's
  graph. `AgentExecutor` supplies ordinary accepted-edge context and existing
  record inputs without changing retained conversation contracts.

No discriminator is increased because these family contracts are preserved, not
because equal versions prove installation compatibility. Deployment applicability
is unknown; no unreleased-cutover grouping or equal-number reuse is claimed.
Existing-config init preserves YAML/prompts, while fresh profile initialization
receives the new graph/closure under ordinary fresh-init preconditions.

Removing/replacing a node identity from the selected workflow of a reached active
canonical card is incompatible adoption, including **non-tombstoned DONE/FAILED**,
not merely running actors or a node known to have executed. Thus removing this
project handler requires separately consented complete reset or explicitly
owner-requested external offline migration before use. Stopping and reconciling
YAML/prompts, preserving custom guidance, or passing compilation/startup/readiness
is insufficient. A reached tombstone terminates workflow/session admission;
unused declarations and changes outside the participating-identity predicate are
not made incompatible by this rule. Independent format cutovers still apply.

`persistence/current-generated-graph.ts` admits linked cards and requires current
configured distinct node-agent indexes, not a stored prior graph; same-agent node
removal can leave all those indexes present. There is no
detector, alias, compatibility route, converter or historical verdict rewrite.
Any future external migration must resolve the exact source/target identities,
preserve evidenced historical facts and validate the complete candidate under the
[offline gates](../runbook/state-adoption.md#explicit-external-offline-migration); this entry specifies no
transformation and authorizes no operation. Source revert alone does not revert
materialized inputs or reopen historical DONE. Binary-only rollback is not
certified against this identity change or independent format cutovers.

### Shell stdout record authorship (2026-10-19)

Exact implementation parent: `ed4aa204f4a2f0aec32baa025f5813226f41b91b`.
Accepted-record artifacts advance **2→3**: required discriminated `author` replaces
`writer_agent`. Agent, bootstrap/repair runtime and shell-stdout authors remain
distinct; a new shell invocation may publish equal content as a new factual
accepted version, without reusing an agent verdict. Ordinary content/hash/size,
immutable card provenance, predecessor chain and artifact-before-head publication
remain. Record-head **3** is unchanged; a head selecting an old accepted2 artifact
fails when that artifact is consumed. Current/history/API and repair consumers
use the same strict author contract. There is no old-author normalization.

Workflow input advances **1→2**, including unbound workflows. Optional node-level
`stdout_record: check-report.md` names exactly one declared nonbootstrap own-card
record with a `continue/updated` requirement. Only `shell.run` nodes can select
it; agents, other operations and hooks cannot. Initializer **1** is unchanged.

Conversation index/genesis/segment **12** and typed record
selection observations are unchanged: ordinary tool data is opaque under
`contracts/tool-result.ts`; author metadata is not a new typed observation or
specialized process result. Retained observations are factual, never rewritten
to the new author shape. `tests/contracts/record-observation-foundation.test.ts`
publishes real current/historical record-read settlements with `content_author`,
strictly reads retained format12 history, materializes it, projects public rows
and an actual OpenAI request, and publishes/consumes a compacted successor with
unchanged typed selection facts. An old opaque `writer_agent` observation remains
unchanged through those consumers. `tests/tools/card-version-provider.test.ts`
independently retains old opaque card observations. The real process producers in
`tests/e2e/process-inline-output.e2e.test.ts` retain their specialized result shape
through strict format12 current/history consumption, actual compaction and
provider/public projection; no record author fields or shell-publication mutation observations
are added to those results. `tests/e2e/execution-evidence.e2e.test.ts` and the
existing production-server browser journey exercise workflow2 capture-to-record3
publication, equal-content versions, independent capture deletion, normal record
history/diffs and privacy-filtered display/download. These are source-contract
proofs, not installed-state or model-comprehension claims.

Deployment applicability is unknown; no unreleased version reuse is claimed.
Old/mixed state stays a stopped blocker. Adoption requires matching configuration
and release plus a separately consented reset or explicitly requested external
offline migration; this source change authorizes neither. Binary-only rollback
after new writes is unsupported.

### Stateless node operations (2026-10-19)

Exact implementation parent: `a768ee4a0bf341738c5ebfa55fa8b85cf219f2ed`.
Ordinary `card-version` and `card-tombstone` artifact `format_version` advance
**2→3** together. Embedded workflow results replace `agent_name` with strict
`executor:{kind:'agent',agent}` or
`executor:{kind:'action',action,contract_version,provider,invocation_id}`.
No generic operation values or hook results become card results. Both ordinary
publication sites, tombstone publication, strict current/history/repair readers
and generated Files artifact projections use3. Card-head and mailbox remain1.
Reached card2 history and previous selections fail strictly.
No startup history scan, compatibility reader, normalization or stored observation rewrite is added.

The new lazy card-owned `records/executions.jsonl` family starts at
`version:1,type:'card-execution'`. Invocation entry, positive process spawn and
known settlement observations are strict nonempty envelope rows. Exact recorded
capture references select runner-owned files; declared artifacts are mutable
current-source references, not historical snapshots. An unmatched entry is valid
incomplete evidence, never permission to replay. Complete malformed rows fail
on consumption; only an identifiable unterminated suffix may be truncated.

The formerly unversioned workflow input establishes `format_version:1`, selecting
agent or exact qualified/versioned stateless operations, typed routes and input
bindings. `shell.run` declares operation contract1. Actions consume exact
accepted authored records but never author or close them, and create no synthetic
conversation, tool call or provider attempt.

Nested-owner evidence: `schemas/lifecycle.ts` strictly owns the changed card
result; retained generic card-tool data remains `unknown` in conversation12.
The card-version-provider regression exercises an old `agent_name` workflow
result through actual strict segment consumption, materialization, OpenAI
serialization and outbound projection without changing its digest or meaning.
Specialized agent process-result contracts are untouched. Agent handoff appends
quoted selected facts via existing text rows, not a new nested conversation field.

Deployed applicability of parent/target contracts is unknown; no unreleased
version reuse is claimed. These fresh source bumps make no deployment claim. Adoption
requires a separately consented complete reset or explicitly requested external
offline migration to the matching pinned release, with stopped exclusion,
preserved complete backup and strict complete linked/indexed-history validation.
Source completion authorizes no migration, deployment, restart or Run.

### Minimal card bodies EV01 (2026-10-19)

Exact implementation parent: `54e04123885de26d8fa81a1677d2c80ecc18d815`.
At that parent `persistence/canonical-card-artifacts.ts` requires format1 for
`kind:card-version` and `kind:card-tombstone`; `card-files.ts` emits format1
at both ordinary publication sites and the tombstone publication site. This
source freshly advances each of those artifact variants' `format_version`
**1→2**. Their strict embedded `card`/`final_card` loses nine required-null
members: `subtype`, `assigned_to`, `metrics`, `estimate`, `started_at`,
`duration_ms`, `status_text_author_session_id`, `latest_self_report`, `metadata`.
They are absent, not optional, stripped or normalized. Retained status text/time,
lifecycle/result/provenance, relationships, revisions and history meaning remain.

Card-head and mailbox-message `format_version` remain **1**, including previous
head slots: neither embeds the changed card shape or changes selection semantics.
Generated Files historical ordinary/tombstone wrappers emit **2**, synchronized
with their artifact view, not a separate durable family. Current `card-current`
stays versionless. The independent record0/templates cutover was not reopened.

Nested-owner evidence: strict retained conversation validation consumes the common
tool-result envelope with `data:unknown`, not today's CardRecord. Composition
specializes process results only; ordinary card-result text reaches the actual
OpenAI serializer unchanged. Public invocation projection preserves opaque card
data and recorded artifact digests while legitimately reserializing JSON and
recomputing only the transient projected row's content hash. Record observations
remain strict conversation12 baseline/draft/accepted selections, not embedded card
bodies; accepted-record card-history provenance remains an exact immutable link.
The focused card-version-provider regression covers strict retained segment reads,
materialization, provider serialization and outbound semantic preservation of an
old all-null card observation, alongside new minimal tool output/digest derivation.
It grants no acceptance of canonical artifact1 or old conversation envelopes.

These are fresh bumps, not an unreleased-cutover exception or installation claim.
Dated JSQLite2 conversation10 workspace evidence and reported absence of prerequisite
adoption do not certify current deployment. Complete old canonical artifacts,
including all-null bodies, fail strict current or reached-history consumption;
previous heads selecting them cannot qualify as current-format repair candidates.
No proactive history scan or stored result/hash rewrite is introduced.

Source work authorizes no deployment, service action, migration, reset or Run.
The owner intends one later separately requested final-release external migration,
under the runbook's stopped exclusion, complete preserved backup, independent
complete candidate and strict linked/indexed-history validation gates; alternatively
a destructive reset requires its own consent. Neither family numbers nor equal
outer envelopes establish whole-release compatibility. Binary-only rollback after
new writes is unsupported; matching complete-state/release restoration requires
separate authorization. Historical equal-number incompatibilities below remain
honest source provenance, not supported old representations.

### Record document 0 and selected node templates (2026-10-18)

Exact implementation parent: `10463cd83369b1eda687525c6522492836f133c0`.
This source changes record-head `format_version` **2→3**, including previous
slots: current-only baseline0, explicit draft document/target versions and removal
of seed fingerprints. Immutable accepted-record artifacts advance **1→2**:
consecutive document numbering is independent of mutation revisions; historical
projection has no known head identity or publication revision. No retained file
is renumbered by the product. Bootstrap/repair accepted1 attribution stays factual.

The single conversation family advances index/genesis `format_version` and
segment-envelope `version` **11→12** together. Baseline and explicit draft
version/target observations replace `unfilled`, including nested tool results,
compacted latest-current facts, public projections and model composition.
Historical tool/VFS selections expose null mutation revision/head, never a version
relabelled as revision. Current observations retain exact head UUID/revision.

Formerly unversioned initialization `{content,at}` is replaced with explicit
owning input `initialization:{format_version:1,template}` and node
`initialize_records`. Macro/include syntax is compiled, not preserved literally;
`${NAME}` remains data. Already established heads suppress rendering entirely.
Explicit clean remains separate and does not rerender retained text.

Provider/app-log shared `version:1,type:rows` is **unchanged**. The three OpenAI
transport adapters emit transport metadata, `llm-provider-attempt.ts` adds endpoint
and method, and publication/retained/public readers use the unchanged strict
transport-specific schemas in `agents/provider-exchange-outbound.ts` via
`provider-exchange-projection.ts` and `persistence/provider-exchange-log.ts`.
Record facts are instead composed from conversation observations through
`publicRecordSelection`; their change belongs to conversation12, not provider
evidence metadata. This is a strict nested-contract trace, not an opacity claim.
Card families and other durable owners have no intended change.

These are fresh bumps, not an unreleased-cutover exception. Source applicability
is the parent above; dated workspace evidence of JSQLite2 conversation10 does not
certify current installations or target deployment. Old/mixed state and old
initialization input block strictly. Source completion authorizes no adoption.
Later adoption requires a separately consented reset or explicitly requested
external offline migration to a pinned final matching release, complete preserved
stopped backup and strict complete linked/indexed-history candidate validation.
Never infer template origin from equal text or invent historical authorship,
acceptance or observations. No converter, dual reader, backfill, implicit reset
or binary-only downgrade is introduced.

### Node-entry record scaffolds (2026-10-16)

Exact implementation parent: `07ed080bb4cd4be78b1ba223f64a5fb7fbe90082`.
Target is this coherent source changeset, not an invented self-referential commit.
`persistence/canonical-record-artifacts.ts` and `authored-record-files.ts` advance
record-head `format_version` **1→2**, including exact previous slots. Every non-null
draft requires nullable `seed_sha256`, preserving its opening commitment through
edits; equality with current content hash means unfilled. Such effective content
cannot satisfy gates or close as authored work, even with accepted backing. Heads
retain the same paths, selection, head identities and publication protocol.
Immutable `accepted-record` artifacts and embedded accepted snapshots remain
**format 1**: body, attribution, predecessor, provenance and historical acceptance
meanings are unchanged. The previously shared schema identity is separated by owner,
not a dual reader or permission to bump accepted artifacts unnecessarily.

The single conversation family advances index and ordinary/compacted genesis
`format_version` **10→11** and segment-envelope `version` **10→11**, retaining
`type:conversation-segment`. Typed draft selections require `unfilled`, including
nested observations and compacted latest descriptor facts. Public projections and
historical rendering preserve that recorded fact and independent accepted backing;
no current-template reconstruction or automatic-opener authorship is introduced.
Source evidence: those schema/publication owners, `schemas/record-observation.ts`,
`persistence/record-observation.ts`, exact requirement preparation in
`runtime/actors/agent-node-execution.ts`, shared eligibility/close consumers, and
conversation compaction/public/UI projections.

Applicability: workspace memory records `cb2bb15c37729a0e516dcf5ed3da83d111222bf5`
actually deployed to JSQLite2 on **2026-10-16**, with conversation **10**. This dated
evidence is not a new live inspection or installation inventory. The source parent
also consumes 10; this is a fresh bump, not reuse of an unreleased 9→10 cutover.
No target deployment or adoption is claimed. Old/mixed retained heads/conversations
strictly block. Adoption requires separately consented destructive complete reset
or explicitly owner-requested external offline migration of an identified project
to a pinned matching release, with stopped exclusion, successful complete preserved
backup, independent complete candidate and strict linked/indexed history validation.
This work authorizes neither operation. A future migration must preserve old draft
authorship honestly, not infer seed provenance from today's config. Binary-only
rollback after new writes is unsupported; matching complete-state/release rollback
is separately authorized. No converter, probing, normalization, backfill or dual path.

Workflow YAML remains an unversioned input with optional/null literal initialization;
only its exact owning content path skips environment interpolation.
Raw PNG bytes are unchanged under the bumped owning conversation descriptor.
This entry records node-entry scaffolds, not creation-time support.

### Record-prompt excerpts (2026-10-16)

Exact implementation parent: `d27a34d42fe09d54756c686241aa2707535eec5e`.
Conversation index and ordinary/compacted genesis `format_version` advance **9→10**;
conversation-segment envelope `version` advances **9→10** (same owning conversation
contract, not independent family numbering). `record-observation.ts` now admits
strict `exposure:{kind:'excerpt'}` for a non-complete source-body presentation,
including nested rows and compacted latest descriptor facts; absence/empty selection
rejects excerpt. Existing full-body/slice/reference/metadata meanings are unchanged.

`runtime/records/record-prompt-content.ts` preserves small/null substitutions and
prepares raw bodies over 32768 UTF-8 bytes as complete supplier JSON encoding →
existing record-prompt outbound redaction → scalar-safe display head/tail and
disclosure/current-pointer notice → fresh JSON quoting of the entire preview.
The prepass output is opaque text, never parsed back. The retained display allocation
is at most 8192 bytes per end, not a final JSON/notice/host or total-context bound.
If redaction leaves at most 16384 bytes, display appears once without further middle
elision. Every oversized transformation has excerpt exposure. Source provenance
identifies selected source, not display-byte equality; actual rendered prompt text
is persisted, protected and summarized by existing owners. Versionless pointers
select latest effective content through ordinary bounded reads, not historical
omitted bytes. Separate full accepted bootstrap and record storage remain unchanged.

This cutover also includes the shared raw/encoded inline masking correction used
by that durable prepass: conservative candidates and boundary checks remain, with
escape-aware complete double-quoted extension only for actually masked recognized
secret values. Non-secret/unmodified candidates retain original advancement and
incomplete values retain conservative coverage. New prompt bytes therefore differ
durably; separately, current/history/protected public projection and other existing
outbound callers can conceal previously exposed escaped-quote suffixes transiently.
No retained old rows are rewritten or reinterpreted; opaque result/evidence bytes
still mean what was recorded, with no new non-conversation validation requirement.

Applicability: the owner supplied that format 9 is deployed, with incident
`4edc1c7b`; installed commit/date were not inspected. This is a fresh 9→10 bump,
not unreleased version reuse. Source completion grants no deployment/adoption,
migration, reset or rollback permission. Old/mixed state blocks strictly; adoption
requires a separately consented complete reset or explicitly requested external
offline migration under the runbook gates. Binary-only rollback against new writes
is unsupported. No converter, compatibility reader, probing or automatic reset.

Raw selected PNG bytes are unchanged under the bumped owning conversation descriptor.

### Explicit activation and record context (2026-10-13)

Exact source parent: `4933242451429396049631c11b3d61ea258808d4`, conversation 8.
This coherent source unit freshly advances conversation index and ordinary/compacted
genesis `format_version:8→9` and segment envelope `version:8→9`, retaining
`type:conversation-segment`; the previous index shares its selector contract.
Installed source applicability is unknown. No undeployed format-8 exception is assumed.

The source contract adds owner-produced current/historical record selection
and metadata/slice/full/reference exposure descriptors on exact successful tool
settlements, descriptor-only preparation rows, and actual workflow-origin
`record_prompt` text. Required compacted facts include a strict explicit
`latestRecordObservations` array, initialized empty only for genuinely new history.
Latest knowledge derives in canonical source order per conversation/card/record/view,
including current reads and known mutation results, then merges retained suffix;
immutable historical reads never advance it. Facts contain no body/template text
and preserve source coordinates/time. Record prompts independently use existing
keyed-latest or anonymous protection. Missing facts and old/mixed 8 data fail;
no returned JSON parsing, inferred observations, backfill or compatibility path exists.

Current bootstrap preparation now supplies the full accepted body afresh at each new
logical operation, separately from stable card/node blocks. Its descriptor-only
preparation occurrence records actual selection/full exposure, not historical body
bytes, and deduplicates only against actual latest conversation knowledge. Same-operation
maintenance and retries retain the captured snapshot. This is part of this same
unpublished coherent 8→9 source unit, not another format family or record acceptance change.

The same unpublished source unit now implements conditional prompt production:
finite own-card declarations, accepted/effective same-read union with bootstrap,
pre-batch actual-conversation comparison, opaque body substitution and one ordered
prompt/descriptor envelope. Primary and summary project descriptor-only knowledge
independently of protected text. This completes those format-9 producer meanings,
not a second bump or a deployed cutover; record family remains unchanged.

The same unpublished source unit now requires named prepared evidence for actual
activation identity, stable card orientation, trusted root/parent/global caller and
exact rendered parent direction (null for root/globals). Parent invocation provenance
comes from the retained exact owner/lease, not caller-supplied authority or transcript
reconstruction. Root caller is valid only for `project`; parent card/session must name
the exact immediate parent. Role/node/orientation/parent text is positively projected and privacy
filtered. Global non-model ingress remains explicitly not applicable; unrecorded
text remains unavailable, never today's template. This nested incompatibility shares
the already-started coherent 8→9 source unit; no unrelated family changes.

Current/history/protected/fact public projections separately select descriptor
identity/exposure/source and redact text and metadata, omitting internal raw hashes,
tool-policy templates and evidence arguments. Actual conditional bytes and recorded
role/node/parent orientation remain inspectable; prepared-bootstrap descriptors link
immutable record evidence, not reconstructed historical request text. Source evidence
is the owning schemas, synchronous supplier, exact result settlement, compaction
derivation and shared public projector/timeline. This is one coherent source 8→9
change, not an installed-release or delivery certification.

The later 2026-10-14 public `record_prompt` redaction correction is separate from
8→9. `canonical-conversation-outbound.ts` selects encoded rules in `redaction/text.ts`
for the supplier's JSON-string layer; it filters retained text at read time without
rewriting or reconstructing it. Private model context and strict retained
consumption are unchanged. Installed applicability is unknown.

Source completion grants no deployment, reset, migration or Run. Adoption requires
separately consented complete reset or explicitly requested external offline migration
to a pinned matching release under the runbook/AGENTS gates. Historical read JSON
cannot be converted into invented typed knowledge. Binary-only downgrade over 9 is
unsupported; complete-state/matching-release rollback is separately authorized.

### Provider overload diagnostics (2026-10-12)

Exact implementation parent: `2c9ed2ab7d0f2354f4281d2e65dd25925b0c0108`.
`agents/failed-provider-request-diagnostics.ts` advances private
`kind:failed-provider-request-diagnostic` **`format_version:2→3`** by adding
strict `failure_kind:server_overloaded`. This is a fresh owner-local bump,
not an assumed unreleased shared cutover. The privacy projection and
`privacy_policy:'failed-provider-request-privacy-2'` remain unchanged.
New opt-in activations write only 3 with the existing capture bounds/source
attribution. Retained diagnostics have no runtime reader/index: old files remain
untouched/unconsumed, with no reset, converter, probing, scan or migration needed
for this isolated adoption. Parent deployment is incident-reported provenance,
not independently certified here; no deployment date or installed-state claim is made.

Source evidence is the strict diagnostic schema/writer and diagnostic-pipeline
tests. Invocation retry state remains in memory; app-log and provider evidence
retain shared envelope **1** and their existing error/status fields, not the
private capture's new failure-kind enum.

### Historical instruction evidence (2026-10-11)

Exact implementation parent: `10900176cfe8f28fd0501664b0db201b73ec8eec`.
This coherent cutover freshly advances conversation index and ordinary/compacted
genesis `format_version:7→8` and segment envelope `version:7→8`, retaining
`type:conversation-segment`. `persistence/canonical-conversation-artifacts.ts`
owns these discriminators; previous index slots share the selector contract.
`schemas/activation-instructions.ts` owns the shared strict activation parser.
Every activation payload requires `instructions`: prepared rendered role text
and nullable exact node ID/text, explicit `unavailable/not_recorded`, or global
`not_applicable/non_model_ingress`. Card prepared snapshots require a node; globals
have none. New model-backed producers record prepared values, never absence.
Existing card user text/model-repair rows may positively record only
`instruction_origin:'workflow_prompt'`, including embedded protected prompts.
Unmarked rows are not inferred to be human-authored or retroactively classified.

Snapshots are structural evidence, excluded from provider/summarizer context,
accounting and protected/fact selection. Public projection positively selects and
independently privacy-filters role/node text. Preparation is not delivery evidence;
compaction retains source snapshots only in their indexed source segments.
Source applicability is conversation 7 at the exact parent; installed deployment
applicability is unknown. This is not reuse of the 6→7 cutover or evidence of an
undeployed format-8 release. Old/mixed retained state strictly blocks.
Source completion authorizes no adoption, deployment, reset or migration. Adoption
requires separately consented complete reset or explicitly requested external offline
migration to a pinned matching release under all AGENTS/runbook gates. Unknown
historical instructions stay unavailable; current templates, hashes, private
diagnostics and resemblance cannot invent text or provenance. No product converter,
dual reader or normalization is provided; binary-only downgrade over 8 is unsupported.

### Minimal dynamic MCP definitions (2026-10-10)

Exact source/implementation parent: `e980b1b14ce859808e469d4e2018e75f142ab30d`.
Target is this coherent source changeset. The genuinely new lazy configuration
family `.saivage/config/mcp-servers.json` declares `format_version:1`,
`type:mcp-server-definitions` and a strict `servers` connection map. Its owner,
schema and stateless synchronous reader/writer are `src/mcp/server-definitions.ts`;
connection schemas are factored from `src/schemas/saivage-config.ts`. Absence is
intentional empty state. Definitions are preserved by normal reset and complete
backup, never autostart, and cannot shadow YAML. Older binaries may ignore this
file; binary-only downgrade is not an approved rollback.

At that cutover conversation index/genesis/segment remained **7**. Prior name-only MCP input and new
bound/registration input are arbitrary recorded call JSON and generic result data,
not executable retained contracts. Current strict reader, materializer and outbound
projector tests retain both as historical facts without inventing bindings or replay.
See `tests/mcp/mcp-historical-topology.test.ts` for the no-bump evidence. The prior
conversation-7 summary-maintenance cutover below is preserved, not shared with this
change. Deployment applicability is unknown; no undeployed/shared-cutover exception
is claimed. No migration, reset, deployment or live adoption is performed here.

Operator YAML remains unversioned at this boundary, with unchanged
disabled/autostart semantics.

### Loss-tolerant summary maintenance (2026-10-10)

Source/implementation parent: `9dce1e8eef3e43d04a7711f3c4225fcfc30ae5c4`.
Target: this coherent source changeset, not a self-referential invented commit hash.
Owning schemas/producers are `canonical-conversation-artifacts.ts` and
`conversation-file.ts`; compactor/validator/actor and strict current/historical,
bootstrap and repair consumers adopt them together. Index and ordinary/compacted
genesis `format_version:6→7`, segment envelope `version:6→7`, unchanged
`type:conversation-segment`. Coverage may now mean strict structural selection with
declared omission of covered compactable narrative and all inherited summary prose,
not successful semantic refine of every compactable component. Nested history still
has exactly summary text, protected prompts and newest required model facts. Ordinary
semantic summaries remain ordinary summaries. Exact protected coordinates, canonical
facts, continuation and unconsumed suffix remain strict. Refusal metadata is call-local,
not persisted. The durable `compaction-summary-blocked` literal/schema is unchanged.

Examined source and safe operator reports identify installed source `9dce1e8e`;
no independent live certification occurred. This is a fresh bump, not reuse of an
evidenced undeployed format-6 cutover. Raw selected PNGs remain descriptor-governed
with unchanged pixels.

Old/mixed indexed state blocks strictly; no probing, compatibility or implicit reset.
Adoption requires separately consented complete reset or explicitly requested external
offline migration to a pinned matching target under the runbook/AGENTS full gates.
Every retained canonical index/genesis/envelope and applicable previous selector must
match that target, preserving factual content/identities/links; historical generated
summaries must not be relabeled as observed omission, nor provider effects fabricated.
Normal compaction leaves prior indexed bytes unchanged; external adoption reencoding
is a distinct authorized operation. Source completion grants no instance action,
including JSQLite2. Startup alone is not complete validation, and binary-only downgrade
after 7 publication is unsupported. Loss beyond accepted active-memory omission needs
explicit concrete disclosure/consent.

### Durable-preserving unavailable process observations (#2, 2026-10-09)

Implementation parent: `5936c08ec67e8748ea741faf1705a3bf885d8378`.
Original reproduction baseline `f8d05e75`; incident registry/runner source
`7a9a6415` remains unchanged through that parent. Current API observations add
required evidence and unavailable status; successful `list_processes_tool` pages
may retain those redacted facts as generic recorded query data. This **is persisted**,
but does not change the existing unconstrained successful `ToolResult.data` domain.
Canonical conversation reader/semantic validator retain pairing, policy and content
hash checks without parsing list items through ProcessView. Current-primary's strict
process set is only run/wait/kill; historical list presentation selects supplied
generic fields. Prior list observations lacking evidence remain valid and unchanged,
not backfilled or reinterpreted. Strict successful command payload/status is unchanged;
unavailable commands use the existing failed error-string/no-data envelope.

Conversation **6** remains unchanged; raw process output is still ordinary bytes
at the same paths. Installed applicability is unknown. This change alone needs
no migration or reset.

### Durable-preserving native MCP invocation telemetry (F-05, 2026-10-09)

Source evidence: the regression was introduced by `cadf0f21`, observed at audit
baseline `f8d05e75` and implementation parent
`2c25b70d5c6d8a67ef592ad3a3caaea1ab6d451d`. This F-05 source changeset
corrects the runtime producer: a validated returned native `isError:true` envelope
now supplies `success:false` to the existing counter/event owners; false or absent
`isError` supplies true. `cadf0f21^:src/mcp/tools-call-response.ts` threw
`TOOL_EXECUTION_ERROR` for native true, reaching the existing failure telemetry
branch. Canonical Errors semantics remained failed MCP invocations. This restores
future production of that existing meaning, not a new retained interpretation.
Synthetic actual-runtime and production-composition tests cover returned native
outcomes through counters, strict app-log queries, authenticated Errors and the
browser projector, preserving known completed stdio responses after closure.

The shared `version:1,type:rows` envelope remains unchanged:
`mcp_tool_invocation.success:false` already denotes failure and `error` is optional.
Existing incorrectly recorded success rows remain successes; neither history
reconstruction nor append-only rewrite applies. Later image projection failures
remain distinct from known native invocation outcomes. Installed applicability
is unknown; this fix alone requires no migration or reset.

### Future MCP discovery settlement (F-07, 2026-10-09)

Source evidence: examined `f8d05e75`, implementation parent `6cb23dd2`, and
the existing lifecycle baseline `422b315f`; deployment/release applicability is
unknown. For future known discovery rejections, `tools/mcp-provider.ts` produces
the existing failed executed ToolResult with evidence `none`. Retained failed
results, attribution, unmatched calls and
uncertainty mates keep their existing interpretation and are never rewritten.
Synthetic production-composition coverage strictly consumes the new call/result
pairs, including a distinct corrective new start, through the current reader.

Conversation **6** remains unchanged; earlier 5→6 adoption remains independent.

### Protocol-owned failed-provider diagnostic privacy (F-01, 2026-10-09)

Existing diagnostic family **`format_version:1 → 2`**, unchanged
`kind:failed-provider-request-diagnostic`; `privacy_policy` changes from
`failed-provider-request-privacy-1` to `failed-provider-request-privacy-2`.
The policy tag does not replace the owning family bump. The source contract was
introduced by `f8d05e75a7918cd74f7c24ec6f4a020fe4a3ce49` (historical introduction
below); this implementation's source parent is `d2092d63`. Installed/released
applicability is **unknown**: this is a fresh bump, not a shared unreleased cutover
or invented deployment date.

Evidence: strict v2 producer in `agents/failed-provider-request-diagnostics.ts`
and adjacent pure `failed-provider-request-projection.ts`; synthetic privacy and
pipeline regressions exercise actual Responses parsing/private-row publication/
same-account replay and actual prepared Codex system strings. Native positions now
use positive visible-field projection, omitting annotations, unknown items/content
and extensions without echoing unknown keys; a fixed aggregate extension marker
and precise subtree counts change retained diagnostic interpretation. Ordinary
application JSON retains type/ID-shaped data subject to structured/text privacy.
Raw submitted serialization/hash, transport and canonical replay remain unchanged.

New activations publish only v2; there is no retained reader/index. V1 files remain
untouched and must not be claimed to satisfy v2 privacy. Reused activation UUIDs
remain disabled. No scan, conversion, automatic disposal, application-state reset
or migration is needed or authorized for this isolated observational family.
External disposal and deployment require separate operator scope.

### Historical introduction: private failed-provider diagnostic family (2026-10-09)

New family initial **`format_version:1`**, strict
`kind:failed-provider-request-diagnostic`, owned by
`src/agents/failed-provider-request-diagnostics.ts` (schema, privacy projection and
direct publisher). Exact path:
`.saivage/diagnostics/failed-provider-requests/<activation-UUID>/<diagnostic-UUID>.json`.
There is no selector/index or normal retained-document consumption. An exclusively
claimed activation directory and self-ignoring `.gitignore` precede publication;
reuse disables capture without retained reads. Later incompatible diagnostic shape
or interpretation requires this family's bump, not silent normalization.

Source applicability: reviewed baseline
`b818acddaf8194ec6c7a2964f2eaa4251dd9ec48`, freshness-checked introduction parent
`615ae32ce028ca32047cb4d31dad30e613a77144`. These are source boundaries only;
deployment/release applicability is **unknown**, not evidence of an unreleased
shared cutover. Evidence: the owner above, `agents/llm-provider-attempt.ts`,
`agents/invocation-service.ts`, `contracts/provider-request.ts`, actor/application
pinned-offset plumbing, CLI/start-input composition and
`workspace/file-access-security.ts`; synthetic pipeline/privacy/publication and
Files/startup tests cover these source contracts, not installed-state adoption.

The document records actual submitted-string raw hash/UTF-8 size, separately hashed
decoded stored body, exact/redacted/omitted fidelity, reencoding and counted privacy/
size omissions, canonical source versus actual invocation, purpose/input/final
attempt index and observed versus embedded statuses. Sensitive projected text is
not a secret-free export, replay fixture or provider receipt. CLI-only explicit
`start --failed-provider-diagnostics <UUID>` adoption is finite (16 failure slots,
one hour, 8 MiB per publication; metadata-only at most 16 KiB), not persistent YAML
or a canonical evidence field. Files excludes the new private subtree and aliases.

This feature alone needs no reset/migration of already-valid canonical state.
Diagnostics accumulate separately from reset's four roots with no scan/cleanup.
Older Files lacks the exclusion: rollback must remove the opt-in argument and
separately avoid exposing retained diagnostics through old releases, or remain on
patched source. Deployment, reset and explicit external migration consent remain
separate; no converter or old-format reader is introduced. See the
[runbook](../runbook/diagnosis.md#private-failed-request-captures).

### Future MCP result content (source baseline `422b315f`)

The native result mapper (`mcp/native-result.ts`, `tools/mcp-native-result.ts`)
validates live `CallToolResult` input and produces ordered text/image results
under conversation **6**. Selected PNGs still use the existing descriptor,
provenance and session layout in `canonical-conversation-artifacts.ts` and
`conversation-file.ts`. Native metadata and capture/discovery facts in result
data remain opaque observations, not strict producer-specific retained fields.
Historical MCP data is neither normalized nor reinterpreted. Installed
applicability is unknown; the 5→6 adoption decision is separate.

### Known incompatible changes

These source boundaries are directly evidenced, not an exhaustive timeline.
Historical unchanged discriminators are **pre-policy incompatibilities**, not
permission for future reuse or retrospective renumbering. The adoption gates
above apply even where the version numbers match.

| Affected family / discriminator change | Source boundary and evidence | Change and adoption consequence |
| --- | --- | --- |
| Conversation index/genesis/envelope `5→6` | Ordered tool-content implementation against `d3cb2f4a2112ce08fe4f61f09d9904726d005cae`; `canonical-conversation-artifacts.ts`, `conversation-file.ts`, `contracts/{tool-result,conversation-validation,provider-conversation}.ts` and image/context/provider consumers | Replaces singular successful `image` with strict ordered nonempty optional `content` text/image blocks. All selected image occurrences retain exact source-session attribution and order, including retained rows and private-context conversation consumption. PNG bodies remain raw under the owning conversation descriptor contract. Format-5 deployment applicability is unknown: this is a fresh bump, not reuse of the earlier cutover. |
| Card/record representation replacement: card stream artifact `format_version:4` → owner heads/history/mailbox initial `1`; record stream `1` → replacement representation `1` | [`7405fa217df739bea481e93a99e1194a3df7ce1e`](https://github.com/salva/saivage-v3/commit/7405fa217df739bea481e93a99e1194a3df7ce1e), parent `8874026fbc765fe56828c87bee9a809943a7fef3`; diffs in `canonical-card-artifacts.ts`, `canonical-record-artifacts.ts`, `layout.ts` and direct file owners | Replaced `card.jsonl` and `authored-record-version` streams with `card-head` / predecessor-linked `card-version` / `card-tombstone` / `card-message` and `record-head` / `accepted-record` documents. Sparse ordinary/accepted history, current-only queues/drafts and ordinary card provenance replace full mutation streams. Old/mixed layouts fail; this historical representation replacement is **not** a prospective precedent for resetting an existing counter. |
| Card/record heads `format_version:1→1` — historical unchanged discriminator | [`71ad32847325a29c348799235fb95d81b22b652e`](https://github.com/salva/saivage-v3/commit/71ad32847325a29c348799235fb95d81b22b652e); head schemas and `publish-head.ts` | Required fresh `head_id` and exact previous-selector hardlinks; missing identities fail. Previous slots do not guarantee a usable recovery selection. No invented 1→2; [head adoption](../runbook/state-adoption.md#current-selections-previous-slots-and-orphans) remains separately authorized. |
| Conversation index/genesis/envelope `3→4` | [`2f70b3db51529905ea96e2828957f27b1c1efabc`](https://github.com/salva/saivage-v3/commit/2f70b3db51529905ea96e2828957f27b1c1efabc); `canonical-conversation-artifacts.ts`, `conversation-validation.ts` and compaction owners | Removed compaction checksums, retained-row metadata and accumulated accounting while keeping source/cutoff/continuation semantics strict. Older schemas are rejected; unrelated families did not advance. Later 4→5 applies below. |
| App log / provider evidence shared envelope `version:1→1` — historical unchanged discriminator | [`251c93badf43f747dd93c2f99e6f2382fa0716e7`](https://github.com/salva/saivage-v3/commit/251c93badf43f747dd93c2f99e6f2382fa0716e7), parent `93ed39fff82a196ff1252d46547128e125202503`; `contracts/app-log.ts`, `provider-exchange-log.ts`, persistence owner/layout and unchanged `growing-file.ts` | Provider rows moved from app log to session-owned evidence, including owner-specific internal-summary identities. New app log rejects old provider rows; split ownership is not a same-format upgrade. Complete adoption covers all four generated roots, not selective logs. |
| Provider-usage payload, shared envelope `version:1→1` — historical unchanged discriminator | [`a45a1a6323b17bbc98ae1adb90395b66ea931351`](https://github.com/salva/saivage-v3/commit/a45a1a6323b17bbc98ae1adb90395b66ea931351); `contracts/llm-usage.ts`, `provider-exchange.ts` | Added optional cached-input/reasoning-output counters to strict usage. Old readers reject populated new keys; absence does not prove every old file incompatible, certify compatibility or authorize backfill. Preserve omission as unknown; no invented usage. See [payload adoption](../runbook/state-adoption.md#storage-and-interruption). |
| Responses private producer identity and inline process-result payload — earlier source/discriminator boundaries unestablished here | [Runbook storage/adoption warnings](../runbook/state-adoption.md#storage-and-interruption); source owners `contracts/responses-conversation.ts`, `conversation-validation.ts`, `operator-api-processes.ts` and `tools/process-tool-result.ts` | Independent cumulative incompatibilities: required private `producer_account_id` and strict bounded inline stdout/stderr heads/completeness/counts/fallback URLs. The enclosing conversation version recorded at this entry's source boundary is 6, **not evidence of the earlier enclosing versions or a historical 4→4/5→5 change**. External migration must evidence producer/stream facts, not fabricate them. |

The [original observed source tree](https://github.com/salva/saivage-v3/tree/fb0152e99e423f5e5e2db5e28d7e38bb3166b759/src)
preserves historical schemas and direct owners. The examined format-6 baseline
`7a899887ec7b7d5972b2483fb72c219351e29139` includes the ordered-content cutover;
neither reference establishes an installed format. For that cutover,
`agents/provider-exchange-recorder.ts`, `provider-exchange-projection.ts`,
`provider-exchange-outbound.ts` and the Responses/Codex adapters retain request
parameter metadata, outcome/usage and output identities. Native request `input`
and pixels belong to provider wire serialization, not those stored parameters.
App-log rows and shared envelope **1** likewise retain their contracts.

<a name="conversation-image-results-cutover" id="conversation-image-results-cutover"></a>

### Conversation image results — 2026-10-07, conversation format 4→5

Introducing source commit:
`c527da662ef3d2c6db616983643bfbe7aeab1055` (`feat(agents): support immutable image inspection`).
The producer-neutral result follow-up
`9d4f16e5c51feed64de8efccdd35bd1a8388ac95`
(`refactor(agents): decouple typed image results from workspace metadata`)
belongs to this **same undeployed cutover**,
not a format-6 change. No installed instance was deployed or migrated by this
source issue; source completion/push is not deployment, reset or migration permission.

Exact discriminators advance together from **4 to 5**:

- Conversation index `format_version`.
- Ordinary and compacted conversation genesis `format_version`.
- Conversation-segment envelope `version`.

These discriminators are defined together in
`src/persistence/canonical-conversation-artifacts.ts`
(`conversationVersionIndexSchema`, shared `genesisBase`, and
`conversationSegmentEnvelopeSchema`), not inferred from PNG files or release names.

Selected image bodies are ordinary PNG files, not a separate versioned catalog.

The durable successful result may explicitly select one strict image descriptor
`{id,mime_type:'image/png',width,height,byte_length,sha256}` only with an executed
settlement and matching canonical call/result, policy, evidence and hash commitments.
Pixels live in the exact owning session's `images/<UUID>.png`, outside JSONL.
Consumption validates selected bytes/hash/dimensions; metadata inspection does not
inventory binary bodies. Unselected artifacts remain ignored forever.

`view_image` is the only implemented authorized producer. Its workspace metadata
is strict at production and canonical consumption, including sent-dimension
consistency. The lower typed result/constructor is producer-neutral: a future
explicitly implemented producer could supply its own data without pretending to be
`view_image`. This installs no MCP image ingress; arbitrary nested `data.image`,
`image_url` or base64 objects remain ordinary data, never attachments.

#### Adoption and limits

Format-5 consumers reject earlier-format and mixed state. Under the general
adoption gates above, any external migration must preserve evidenced image
selection and provenance without fabricating missing facts. This source record
does not establish installed state, migration fidelity or provider perception.
