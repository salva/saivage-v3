# System architecture

Saivage supports autonomous software development through a card-centered runtime:
configured Planner, Executor and Reviewer nodes separate coordination, engineering
and assessment. The browser observes those owners; it is not a scheduler or
persistence authority. This is the canonical architecture explanation.
[System requirements](../spec/system-specification.md),
[exact UI contracts](../spec/operator-ui-contracts.md) and
[operating procedures](../runbook/index.md) have separate owners.

## Ownership and dependency direction

Trace a change from [workflow compilation and binding](#structural-compilation-and-live-binding)
through [Supervisor dispatch and node execution](#activation-and-node-execution)
to [publication by the domain owner](#canonical-graph-and-direct-persistence).
Then follow the selected evidence into [read models and browser state](#read-models-transport-and-browser-state).
For boundaries between packages see [published entrypoints](#published-package-boundaries).

| Owner | Owns | Does not own |
| --- | --- | --- |
| `schemas`, `contracts` | Strict identities/data, pure validation, operation-indexed transport and execution contracts | Filesystem, provider execution, scheduling or application lifecycles. |
| `config` | Selected YAML/effective input, registered init templates and structural candidate validation | Live replacement of installed workflows or compatibility detection. |
| `cards` / direct persistence owners | Current linked cards, named record mutations, exact selectors/history and file publication | Dispatch, generic stores, transactions or orphan adoption. |
| `runtime` | Compile/bind, Supervisor, CardProcess, NodeExecution, conversation phases, context/compaction | Provider transport implementation or an independent durable runtime-state file. |
| `agents` | Registry/Router, request plans, protocol adapters, attempts, credentials and exchange projection | Card dispatch or runtime actor topology. |
| `tools`, `workspace`, `mcp` | Scoped invocation, resource admission, transport/discovery and owned effects | Inferred role authority, remote restart guarantees or historical replay. |
| `application` | Composition ports, Analyst operation surface, read models, mutations, Oversight schedule and freshness effects | Generic repository/store lifecycle or a second Supervisor. |
| `server`, `boot`, `cli` | Auth/contract transport, process startup/exclusion/terminal coordination, command composition | Browser-side authority, automatic migration or implicit Run. |
| `web` | Accepted REST resources, exact subscriptions, ephemeral selection and safe presentation | Durable currentness, mutation admission, provider context or inferred liveness. |

Deployment supplies external LXC isolation; Saivage neither creates nor verifies
it. Trusted in-container agents may run commands as root. Internal controls
simplify work, prevent accidents and preserve explicit API/data invariants, not
contain that principal. External authentication and outbound confidentiality remain
real boundaries. Ordinary deployments use bearer auth; disabled auth requires
deployment-owned trusted-origin isolation. Wildcard CORS is not authentication.
Bearer tokens remain header-only, never URLs; the UI has no token-login surface.

The `classic-git` and `classic-typed` shared Planner hosts describe project-level
ordinary decision-making and goal-local coordination and repair within accepted
scope. Their [effective prompt composition](prompts.md#author-at-the-effective-owner)
is role guidance, not a new runtime or recovery owner; dispatch, tool admission
and independent acceptance remain with their existing owners.

## Static brand ownership

The twelve canonical logo/badge SVGs live only in `docs/public/brand`. Vite's
`publicDir` selects that directory for UI-root filenames; VitePress packages it
under `<docs-base>brand/`. Both builds bundle all six pairs without runtime
loaders, external image dependencies or source-copy synchronization. Original is
the product default and both favicons; docs select golden blond for dark-theme
navigation, hero and the contextual project-badge example. The operator shell
keeps its light surface and separate project identity.

## Initial publication and commissioning

Initial root publication prepares the exact card directories and all configured
root-session indexes, then the global Analyst index, before selecting the root
head. Oversight stays lazy. The final initial-card publisher does not create or
adopt directories; child creation likewise prepares its exact namespace before
publishing records/artifact/head. Direct CLI mutation composition awaits its
callback under lifecycle exclusion; publication uncertainty retains the lock even
when a test fatal boundary throws.

The native-hybrid evidence contract distinguishes real activation
ownership from root-only bootstrap commissioning. Init/reset own one managed process
registry/runner and a lifecycle-scoped container; signals cancel that initializer
without releasing exclusion. Ordinary release follows callback and process
settlement. Startup creates its one application registry before bootstrap and
passes that same registry/runner into server services and Supervisor. During startup
signals abort initialization, not a terminal cleanup that would join itself.

Fresh bootstrap qualifies clean explicit delivery D and absence of the exact
private ref before generated namespaces. After configured root sessions and Analyst
exist, the managed `commission` step reconsumes D/absence, creates only that ref,
and verifies unchanged checkout/source. Its truthful bootstrap finish precedes
authored records, initial card artifact and selecting head with completed source
facts/policy digest. Strict generated-state admission follows. Retained roots must
match ON/OFF and exact compiled source policy; they never replay commissioning.
Reset preflights clean delivery and unused provisioning before any generated-root
deletion. The provision-required classic-git bundle now compiles and materializes
through public init; [validation](../validation.md#native-git-bundle-qualification) records functional constituent
qualification and known aggregate/security limits.
Structural bootstrap tests alone are not CLI rollout or first-Run evidence.

## Native Git dependent implementation boundary

Card format 6 introduced native source facts. The current immutable artifact
format is **8** (`CARD_ARTIFACT_FORMAT_VERSION` in `src/persistence/canonical-card-artifacts.ts`).
CardService publishes source facts only through the runtime.
Ordinary/tombstone payloads require nullable root/child `git` facts, with immutable
root policy/branch ownership and retained original correction provenance. New
OFF bootstrap, child and repair cards initialize null; commissioned ON root
publication selects completed source facts. Safe read models project detached
source refs/OIDs and redact ref text; no source bytes, approval or helper phase is
stored there. Supervisor owns runtime source sequencing and activation frontiers;
held or mismatched source blocks further execution.

Workflow7 retains the correction participant in the existing compiled state table,
not another engine. Structural declaration compilation selects actual task/feedback
prompts and named agent sessions; runtime compilation and binding enforce ON eligibility.
Generated native transitions distinguish entry, verified saved-entry return and
blocked/failed reporting from authored product edges. Node purpose is explicit in
the compiled contract and graph projections, never inferred from historical text.
The actor excludes correction from product accepted-result promotion; urgent
continuation waits for source settlement and refuses continuation on held source.

Eligible ON workflows use Supervisor/CardService integration. In-process GitWorkflow's
failed-rebase preservation uses two separate invocations: capture final eligible
source leaves without changing the real index, then (only after the owning caller
successfully publishes the snapshot) normalize the real index, abort once, restore
the snapshot and checkpoint/return. Original replay history and current source
selection remain distinct. No saved phase authorizes restart or adoption.

Every Git argv runs directly in its own existing ProcessRunner-managed group.
The coordinator awaits the saved whole-group/capture settlement and reconsumes
current owner authority before continuing. An exited-zero leader with a killed
descendant is containment, never command success. Finite naturally exiting hook
children remain supported; their effects are consumed at the next source check.
The runner owns exact optional binary/NUL stdin and rejects incomplete/broken input.
Publication uncertainty crosses the fatal boundary before cleanup or another read.

Capture treats directories as containers, not retained leaves. Exact native-start
and current-index membership retain now-ignored tracked source; unrelated ignored
data is not captured. Before destructive transitions, only threatened selected
prefixes are checked for uncaptured obstructions. After index-writing hooks settle,
final observations compare bytes, modes, links and index entries without refresh
or index writes, then proceed directly to abort or restore. A hook-created ignored
obstruction means known normalization but held source, not successful return.
Real-index conflict stages may be lost after snapshot selection even when return
later fails. Native-domain qualification alone does not establish complete actor
integration, product acceptance, UI or full native-hook qualification.

The Supervisor's native foundation now enters commissioned root/child source
before provider admission, joins the parked parent's command writers and publishes
its checkpoint before child entry, and returns failed/cancelled/interrupted source
before terminal publication or child-lease delivery. A Supervisor-owned source
task outlives cancellation of the failed agent, but is aborted and joined by the
existing runtime halt. Parent command scopes remain usable after child return;
only their exact node-owned processes are settled at handoff. Snapshot publication
and its N/Q continuation remain within that same live source owner, not restart state.
Urgent source failure requests halt without awaiting the halt that joins the urgent
task, and reports queued/suppressed rather than a successor. The explicitly
provisioned `classic-git` template supports ON with fresh commissioning and
eligible compiled workflows. This does not enable arbitrary activation or adoption
of an existing ref. An unreviewed source return cannot stand in for successful
product settlement. See `src/config/system-templates/classic-git/template.ts`,
`src/runtime/card-process/card-process-config.ts` and the public lifecycle
fixtures in `tests/cli/native-public-lifecycle.test.ts`.

NodeExecution carries the prepared source tuple and node ordinal only in the
same-activation AcceptedNodeResult map. Preparation precedes handoff, record close
and successful emit_result; every await reconsumes current owner/node control and
the applicable record, descendant, review and notification gates. Joining actual
writers leaves the node scope available for ordinary corrective rearm. Reviewer
entry prepares before snapshot/provider admission; approved review verifies that
exact clean selection. Root reviewed completion verifies the promoted tuple without
preparing later source, while retaining assessment exports separately from review
authorship/summary. No approval is serialized into card Git facts.

The processor passes its terminal promoted tuple to Supervisor settlement.
Supervisor joins the processor and delivers on the real parent index, verifies
files/index/refs and publishes parent then child facts before terminal outcome or
lease release. A no-change squash leaves the parent commit unchanged. Later dirt
refuses rather than checkpointing under old approval. Git effects and the two
fact publications are not transactional; a failure leaves a stopped mismatch,
not a retry or automatic return path.

Global workspace mutation and delayed Webfetch save contexts carry the Supervisor's
final source-file admission callback through internal and external Analyst
composition. ON construction requires it. File owners resolve the destination or
its existing ancestor and invoke it synchronously before any mkdir/read-for-edit/
write; multi-file patches classify all destinations before effects. The gate uses
existing status, run identity, prepared launch, active owners and halt/transition
state, plus strict root facts and read-only Git inspection of exact delivery.
Starting ownership is reserved before the first asynchronous entry operation.
There is no whole-Analyst-turn join, source lease or cached admission.

Synchronous Git queries share a finite five-second remaining deadline, disable
optional locks and lazy fetching, and never use status, diff/textconv, refresh,
filters or index/object writes. Unsupported fsmonitor/transform/sparse state
refuses. Real index entries are compared with the selected tree, and actual file
bytes, executable modes and symlink bytes are compared directly with blob hashes.
Missing local objects refuse rather than fetching. Normal mutating Git continues
only through the existing asynchronous managed-command owner.

Frozen ON global capability validation checks canonical provider identity at
declaration and binding. Unknown command-backed/quality/MCP writers cannot be
selected; observation and process containment are unchanged. MCP composition
receives the frozen mode and refuses dynamic capability enlargement at the owning
manager, including HTTP lifecycle calls and persisted reconciliation. Config setters
still validate their complete candidate and require restart; they cannot replace
the current bound surface or weaken the manager's frozen mode.

The compiled correction Executor now runs in its ordinary configured card session
and state table. Native verification joins its command writers without closing the
scope needed for corrective feedback. A refused `source_ready` follows the ordinary
result-correction route; successful verification publishes the actual rewritten tip
before the node returns to its saved entry. Correction results never populate the
product accepted-result map. If correction blocks after a completed rewrite, the
owner verifies/publishes the new tip while retaining the original task and snapshot
provenance for explicit reentry. Snapshot return keeps original C, current O,
native N and detached Q distinct across repeated interruptions. Surviving urgent
correction joins only its retiring node, preserves/returns/reenters source, then
releases the guarded correction successor before ordinary STOPPED continuation.
An entry refusal can publish runtime-owned Git BLOCKED only when the native owner
established the clean exact parent and performed no mutation. Partial transfer or
unqualified source remains held; no provider or compensating checkout is admitted.

## Quality tool ownership

Quality tool binders depend on the contract-layer `QualityToolPort`, not runtime
implementation. Runtime/application composition binds the selected agent's frozen
configuration and actual owner process scope to `executeFiniteOperation`, using the
same compiled definitions as actions. The external Analyst surface uses the configured
Analyst policy, independent of credential attribution. It supplies no card binding,
execution-log observer or record publisher. Shared cleanup completes before private
report bytes become a tool result. Outbound configuration excludes provisioning.

## Observed source query ownership

`contracts/observed-collections.ts` declares the backend-neutral two-operation
`RetrievalPort`. `createObservedCollections` composes logical v1 definitions with
the strict private v2 descriptor and fixed credential when nonempty definitions
are configured. Without them, it does not construct a native query transport.
Runtime composition passes one query owner through Supervisor/card execution and
both Analyst surfaces.

`tools/retrieval-provider.ts` binds `query_observed_collections` to the shared
strict `queryObservedCollectionsInputSchema` in `contracts/observed-collections.ts`.
The JSON Schema projection in `contracts/zod-json-schema.ts` carries field
descriptions into the offered definition. Collection count and uniqueness,
the UTF-8 byte cap, the hit range and both defaults travel as guidance, not
validation keywords. Before execution, `invokeTool` in `tools/invocation.ts`
parses arguments with the original schema and applies defaults for omitted
fields. Retrieval checks whether the requested names are configured.

Tool binding uses the existing observational result policy and caller VFS reader;
custom configured ceilings still decide which operations exist. Oversight remains
unchanged. The private transport is never exposed through show_config or results.

`retrieval/xerj-retrieval.ts` owns authenticated loopback HTTP, redirect refusal,
bounded bodies and request-local catalog/mapping/search projections. Dataset
`run_id` joins native run metadata to the exact adopted root and prefix before
selection; a prefix or guessed destination alone is insufficient. Known native
text carriers (`body`, `impl`, `text`, plus lexical `name`/`title`) and actual
inferred semantic mappings select channels, not a
remembered inventory or universal embedding promise. `observed-collections.ts`
owns logical filtering, ordinary-reader admission, same-content alias projection,
direct excerpt capping and ordinal reciprocal-rank fusion (constant60; weights1:1,
1:2 or2:1). No original-source body reread or independent content mirror is added.
Before membership filtering, a protected, selected-config, physical-card or
publication-shaped representative or member attribution omits the shared body.
Exact alias metadata participates; Files and retrieval share the physical-card
reservation. Ordinary per-member admission still applies. This is postfilter
loss, not clipping, and a permitted alias or native ignore cannot override it.
Excerpts select string `impl` then `body` then `text`; arbitrary inferred columns
are withheld. Native line-window `text` can join/cap lines, so coordinates remain
unavailable. Each logical view aggregates availability across its destinations;
successful metadata never hides another destination's `metadata_unavailable`
limitation, and failed metadata never overwrites available evidence. Metadata
loss keeps coverage unknown.

`ObservedCollections.run` owns the 1,600-candidate budget. It allocates up to
200 remaining slots per destination and channel, charges successful searches
by candidate count before projection and charges failed searches in full.
Mapping failures cost no slots. Even after exhaustion, the loop still reads
later mappings, so availability does not imply a search ran.

`XerjRetrieval.search` sends one lexical request or divides the neural allocation
evenly across elected fields in `body`, `impl`, `text` order. Earlier fields get
the remainder one slot each. It skips zero allocations and reports a limited
page if it omits a field or any response fills its allocation. Across 32
destinations, up to 64 channel searches can request 12,800 slots cumulatively
when pages are sparse. The sequential HTTP ceiling is 162 requests: two catalog,
32 mapping and 128 destination searches (one lexical and up to three neural
requests per destination). All share the same 15-second deadline.

`ObservedCollections.run` decides query success across the whole request, not
from those per-view statuses. It tracks whether any native search succeeded before
candidate projection and continues processing the remaining channels and
destinations within the request limits. After the final abort check, a nonempty
destination selection with no successful search fails the query. An empty
selection needs no search. Listing reports metadata without running searches.

After native error handling, `ObservedCollections.run` uses the same final
packer, `boundResult`, for queries and listings, including listings that report
`native_unavailable`. It measures the result data as compact UTF-8 JSON after
escaping. If the data exceeds 32,000 bytes, it removes the lowest-ranked hit
and rechecks the size after each removal. Only if the data still exceeds the
budget with no hits left does it shorten collection purposes.

`retrieval/xerj-deployment.ts` prepares the optional private descriptor, engine/watch
argv and systemd units offline. It resolves the executable, records descriptive
provenance and verifies the pinned model files; it neither verifies executable
bytes nor exercises the build. Deployment owns external functional qualification
and separate adoption, as well as native lifetime, credentials, assets and
automatic observation. Query admission still uses served evidence and ordinary
reader authority, not a binary identity or qualification check. App
Stop/close and query cancellation do not stop it. No ingestion API, index/mapping
provisioner, custom watcher, capability registry or periodic rebuild exists.
Native persistence is external derived tool state; Saivage adds only the two
strict operator input families recorded in the durable format reference.

## Published package boundaries

Cross-package backend code uses owner-published roots or exact public entrypoints;
implementation imports within an owner stay local. Contracts/schemas retain their
bottom-layer prohibitions even through a public surface. Agents and runtime do not
import one another; workspace does not import runtime; server does not import boot.
Only boot imports server across packages, still through an admitted public surface.
Redaction primitives depend across packages only on schemas/contracts.

The exact reviewed leaf set is in `scripts/check-import-boundaries.cjs`:
`agents/{execution,tool}-api`, `cards/{status,store}-api`, `contracts/tool-api`,
`mcp/{manager,tool}-api`, `persistence/session-api`, `server/server-api`,
`tools/{execution,prompt,tool}-api`, `utils/prompt-api`, `utils/static-raster`,
the sole runtime entry `runtime/runtime-api`, and exact server-only
`schemas/round-id-server`.
Terminal `.ts`/`.js` identify the same entry, not arbitrary neighboring/nested API
leaves. The round-ID generator is not exported from the browser-safe schema root.

`utils/index.ts` exports only `decodeTextBuffer`, `utf8SafeSlice` and `now`.
Admission diagnostics in contracts use `utf8SafeSlice` without loading Sharp.
Image consumers import `utils/static-raster` directly. That entry loads Sharp
eagerly and takes its byte and pixel limits from contracts. Re-exporting it
from the text and clock entry would pull native decoding into contracts imports.

`application/index.ts` publishes composition/read models/preparation; shared
freshness/intervention/lifecycle declarations belong to contracts. Agent execution
ports publish routing/invocation/exchange projection, tool ports the audited runner;
cards status ports expose pure lifecycle/permission predicates without loading
CardService. Runtime remains one consumption-curated aggregate, not newly split
facades. The boundary baseline is zero offending occurrences and an empty-array
digest. The shared scanner selects one rule per import/export occurrence, in
precedence contracts, schemas, redaction, agents→runtime, runtime→agents,
workspace→runtime, server→boot, server import, cross-package deep import; the digest
uses sorted path/rule/target tuples, retaining duplicate occurrences. It is not an
acyclic-module or complete-JavaScript-syntax proof. Type-only imports erase;
value reexports create evaluation edges. Residual application/runtime/tools cycles
are accepted and tested at relevant first entries, not promised universally safe.

## Startup: select, compile, admit, bind, listen

```text
CLI StartInputs → canonical root + bound lifecycle exclusion
  → selected environment/YAML → structural workflows
  → optional first publication + strict current generated-state admission
  → server composition/live bindings → owned services + terminal registrations
  → bounded configured-global settlement
  → Supervisor startup card-chain settlement (execution stays stopped)
  → outbound MCP reconciliation/install → external Analyst listener
  → operator HTTP listen → published lock control endpoint
```

`src/cli.ts` parses command-specific options once, rejects duplicate singletons and
passes typed `StartInputs`; boot does not reparse argv. Root precedence is CLI,
environment, cwd; config is CLI, environment, selected-root default; host/port are
CLI, environment, YAML, defaults. Each chain selects the raw source before
validating it. Token, log level and Node environment remain environment-owned.
`boot/app.ts::startApp` calls `resolveStartupProjectRoot`, creates the terminal
coordinator and acquires bound lifecycle exclusion before environment loading
or generated-state effects. Boot narrows the lock to immutable `{pid,startedAt}`
for injection. Under exclusion, boot passes the canonical pathname
to `loadEnvironment(projectRoot, options, env)` without reselecting the root.
The loader uses it for the default YAML path and workflow compilation, and
`createServerServices` receives it through `environment.projectRoot`. An explicit
YAML path changes only which file is loaded, not the project root.

A post-listen TCP
observation supplies the announced bound address, not delegation authority or proof
of reachability; lock endpoint publication is separate.

The early coordinator/lock cleanup registration is not live service composition.
After optional publication and canonical admission, `createServerServices` binds
workflows, creates Fastify and application/integration owners and registers their
admission/cleanup hooks. It settles configured globals, starts Supervisor recovery,
reconciles/installs outbound MCP, then listens on optional external Analyst MCP.
Server composition registers operator routes/live sync before HTTP listen; boot
publishes the lock endpoint afterward. This is not an all-validation-before-writes
transaction: the lock, first-root prefix, permitted admission tail truncation or
earlier settlement can remain after a later failure. No rollback or speculative
restart loop follows. [Startup diagnosis](../runbook/diagnosis.md#startup-does-not-reach-readiness)
distinguishes the failing boundary.

### Structural compilation and live binding

`ResolvedConfigAuthority` reads and parses YAML, interpolates its ordinary values
(preserving [literal data](../reference/configuration.md#owners-and-selected-input)),
then strictly decodes source config, resolves
omitted `card_types` to the complete registry-default Lean map (no per-key merge), validates the
required effective map and calls `compileProjectWorkflows`. Deleted selectors and
old model shapes fail, not normalize. The same decoder serves mutation
preconditions without compiling current graphs; a correcting candidate is fully
compiled before replacement. Load warnings are
immutable advisory strings without environment values; boot/offline CLI own stderr output, REST its
warning array, without diagnostic reload or probes.

The audited Analyst `reconfigure` tool passes the parsed `ReconfigureParams`
from `src/config/reconfigure-contract.ts` unchanged through
`AnalystConfigMutationService.apply` to `ResolvedConfigAuthority.applyChange`.
The authority publishes YAML for the next start without changing live bindings.
On success, the service builds the public receipt explicitly from `applied:true`,
`requires_restart:true`, the requested `action` and its specific input fields.
The candidate's effective configuration and warnings stay internal.

Compilation has no credentials, network, MCP, process or generated-state effects.
It resolves named agents/tool references/model order, records/globs/gates,
prompts/initializers, entry/node/edge declarations, child permissions and
descendant context. It validates reachability, terminal paths, source requirements
for exports, promotion reachability and transitive child context closure, then
publishes one immutable semantic state table per type. States are ready, lifecycle
entry, node and terminal. Each compiled process transition contains only
`targetStateId` and `semantic`. There is no duplicate destination index or
separate re-entry option. Entries are BACKLOG/CHANGED/BLOCKED/STOPPED;
terminals DONE/FAILED/BLOCKED. Result outcomes and runtime execution failure/block
edges remain distinct. A card selects by immutable type, not init profile or role.

For each `latest_node`, `validateCardTypeTopology` rejects a missing node or
the terminal edge's own source ID before searching from the named predecessor
to that source. Each search shares one fresh visited set across all branches,
including `pending_notifications` alternatives. Even with cycles or converging
branches, each reached non-destination node expands at most once per query.

While collecting prompt IDs from the final validated state table,
`buildCardTypeStateTable` also collects the agent names selected by agent nodes.
Each workflow's immutable `cardSessionAgentNames` set keeps each name at its
first occurrence in state order. The injected Git correction node adds a session
if it alone selects that name; otherwise it shares the existing card session.
Initial session publication, Supervisor recovery and post-discard checks use
first-occurrence order. Generated-state admission, work GC and operator session
candidate construction each sort a copy of the names in code-unit order.

When Git is enabled, Git policy checks and structural workflow assembly share
one fresh map of agent contracts per build. Runtime binding is a separate step.

`compileAgents` carries the optional card-agent `project_descendant_delivery`.
`compileCardTypeInputs` resolves `CompiledDescendantContext.delivery` once:
`on_demand` only for `project` with explicit selection, otherwise `inventory`.
Absent context remains null. `classic-typed` and `lean`
opt in for `reviewer` at `project.review`, independently of workspace URL
resolution. The shared type map does not select delivery. Effective configuration
exposes the saved choice; `projectCompiledGraphs` exposes `delivery` only for
on-demand nodes in the startup graph, not the snapshot or message.

After canonical admission, `bindRuntimeWorkflows` binds the
[specified participant set](../spec/system-specification.md#capacity-arithmetic-and-frozen-preparation).
It installs bindings beside the same tables, using local
structural Router/Registry ports, preserving ordered candidates and complete
capability requests. It retains maximum positive usable input `floor(U*C)-O` for
capacity-eligible candidates without credential/network probes. External-only mode
omits internal Analyst model binding, not its policy/index/evidence requirements
or card participation. Invocation later binds scopes, not source configuration.

Structural compilation freezes an optional `models.routes.<name>.reasoning_effort`
as `CompiledAgentContract.model.reasoningEffort`. Saving the declaration does
not bind it. At server startup, before counting capacity, binding checks the
effective transport of **every** candidate the Router returned for an opted-in
participant. A non-`openai-responses` member fails binding, even if it is a
fallback or cannot contribute capacity. Binding never trims the chain to make
the override work.

### Templates and prompt closure

`config/system-templates/registry.ts` registers `lean` (default), `classic-typed`
and `classic-git` in order. The first two expose complete frozen OFF configs.
`classic-git/template.ts` owns its planning and single-execute leaf declarations.
Its builder parses explicit provisioning, clones the frozen `createClassicConfig`
result and applies native policy, grants and correction bindings to the detached copy.
`OVERSIGHT_ALLOWED_TOOL_NAMES` is the shared contracts-owned allowlist.
`classic-typed/template.ts` calls the factory with its own
`cardTypes`, `resolveWorkspaceUrl: true` and `projectReviewerOnDemand: true`.
Before freezing the config, it grants `resolve_workspace_url` to the Planner,
Executor and Reviewer and sets the project Reviewer's `project_descendant_delivery`
to `on_demand`.

The bundled prompt closure is complete. Config-absent init copies only missing
prompt files from the selected bundle, writes the template marker, and publishes
YAML last. A retry while YAML is still absent also skips existing prompt
destinations, so the effective prompts can differ from the bundle. Existing-config
init preserves the inputs. Runtime follows the instance, not the init-profile
label; see [stopped input comparison](../runbook/state-adoption.md#selected-configuration-and-prompts)
for checking the selected graph and effective prompts. The default
non-native bundled prompt root and omitted card-type map derive from the registry's
`lean` default. Native Git selects `classic-git` for prompts, not for omitted
types. An explicit compile root takes precedence for prompts. Omission or fallback may resolve
differently or fail under a new release; this does not certify retained-state adoption.

The compiler exact-selects project-card/project-shared/bundled-card/bundled-shared
hosts and direct fragments. Global scope uses shared tiers only. It freezes role
tokens and eagerly renders process text; a typed `global` card is not a global
host. Packaging compiles each template standalone and checks exact physical
source and output closure. Full packaging also removes stale profile directories
under `dist/src/config/system-templates/`, leaving shared files intact.
Separate copier tests check source/output byte fidelity.
No cross-profile prompt byte or selected-path equality is required.
Compiled composition runs through build, not routine alone. These checks qualify
source/package instructions and legal paths, not model compliance or improved
quality. Installed adoption remains separate.

`lean/template.ts` builds its own nine types. `createClassicConfig` with
`resolveWorkspaceUrl: true` supplies the OFF base. `deepFreeze` fixes a complete
replacement agent map retaining Analyst, Oversight and Executor and defining
four planning agents. The existing five routes serve seven identities.
`manager` is both the designated planning recipient and the agent with creation
and activation grants at `manage`, so it qualifies for Oversight targeting.
The Planner control binder and `PlannerChildControlPort` use the active parent,
not the spelling `planner`. For project and goal, Planner proposes the order in
`plan.md`; Manager selects outstanding work within the applicable approved
design, including on direct reentry to `manage`. This [role guidance](prompts.md#lean-context-selection)
does not replace Supervisor admission or add a scheduler or approval store.

The [Lean graph](../spec/system-specification.md#lean-design-and-delivery)
separates histories by agent and card, not visit. Its four project/goal
sessions participate in ordinary startup, recovery and work GC. One empty or
uncompacted session can retain the card's entire work area. Each leaf binds
only Executor. The compiler selects the [Lean prompt closure](prompts.md#lean-context-selection)
independently; neither route sharing nor common tool names select another
profile's prompts.

On both Lean planning types, `card-process-config.ts` keys transitions by
`result:${edge.routeId}`, not by destination. `design-review` therefore
retains distinct `revise` and `approved` events into `manage`. Neither edge
needs a prompt: `AgentExecutor.routeContext` uses the transition and staged
result to identify the predecessor, actual verdict, accepted version URLs
and quoted summary. Manager is the card's notification recipient. Routing
both outcomes there gives pending direction a recipient turn before another
planning round without changing mailbox handling. This is separate from the
pending-notification alternative on final `review` approval. Manager already
has child controls; routing doesn't enforce the decision to withhold dispatch.

In `classic-typed`, code `green / still_red → green` and research
`explore / evidence_ready → assess` are promptless authored edges; the three test
routes into `verify` retain their shared evidence-qualification prompt.
`AgentExecutor.routeContext` renders the same compact JSON
handoff for agent predecessors with or without an edge prompt. A promptless
route omits only the prompt message, not the handoff or the destination's
prepared node instructions. The removed edge hosts are absent from the selected source/package
closures; this does not update installed materialized or custom hosts.
[Prompt handling](./prompts.md) owns host tokens, declaration retention,
customization and prepared-versus-historical explanation.

### Canonical admission before readiness

Init validates configuration, compiles workflows and binds project identity under
lifecycle exclusion before `generated-state.ts` classifies the project. First
publication requires all four generated roots absent. For retained state, the
classifier reads the exact project card head and selected ordinary artifact;
record checks belong to shared admission.

On first publication, `project-runtime-bootstrap.ts` calls
`prepareInitialProjectDirectories` to create directories and initialize the
configured root card sessions, then initializes the global Analyst index and
commissions Git when configured. `publishInitialProjectCard` delegates to
`publishInitialCardState` in `card-files.ts` to publish the bootstrap record's
accepted document and head before the root card artifact and head. Failure can
leave partial state; initialization neither reconstructs nor resets it.

`current-generated-graph.ts` traverses linked current cards, validates compiled
parent/type membership, and stops at retained tombstones
before workflow/session/record admission. It reads required Analyst and each
card's distinct configured-agent indexes deterministically, then app log, required
session evidence, optional established Oversight evidence, current conversations
and configured records. For each configured record, `readCurrentAuthoredRecord`
in `authored-record-files.ts` enforces the selection rules: a bootstrap head
must select a valid accepted document even with an open draft, while an absent
optional head stays absent. Empty valid indexes pass; missing required indexes fail. No old card
predecessors or unrelated namespaces are scanned. Current JSON documents have no
torn-tail permission. Broader consumed stopped-card JSONL remains strict, with
owner-local validated current-tail truncation where permitted. Server composition
separately consumes established Oversight current history before readiness.

Selected configuration is not a record of the previous graph. Required indexes
detect some identity changes, not same-agent node removal or every reused index.
Reached active cards, including non-tombstoned DONE/FAILED, still participate in
identity adoption. Never-used unpublished Oversight is different from replacing
known published Oversight. [State adoption](../runbook/state-adoption.md#participating-identity-changes)
owns the operator decision, not a startup fingerprint or session scan.

## Activation and node execution

```text
explicit Run / exact parent-bound child activation
  → Supervisor owner + lease → running publication → ready CardProcess activation
  → NodeExecution common resources → AgentExecutor OR invokeOperation
  → common acceptance/record close → accepted edge or terminal winner
  → natural card outcome publication → optional advisory hook → join/release/delivery
```

### Supervisor and exact authority

Supervisor owns one activation map, singular halt identity and guarded synchronous
`ownershipTransition`. Plain `CardActivationOwner` phases are prepared_root,
child_admission, active and settling. The transition changes in-memory phases,
relationships, currentness, run/gate/leaf/winner state and coherent invalidation;
I/O, abort delivery and joins occur outside it with exact identity checks after
awaits. Active operations requiring a live owner fail if a durably running card
lacks that exact owner. No owner repository,
factory, queue, generation or second authority exists.

Each processor is ready before owner visibility and starts only after known running
publication. Startup has no activation owner. `beginStartProject` selects STOPPED
for a nonempty running chain. Otherwise `cardProcessEntryForStatus` maps the
startable root's lifecycle to BACKLOG, CHANGED, BLOCKED or STOPPED. Preparation
installs the root owner, settles any chain leaf-to-root, calls `enterSource` for
native Git and publishes the project card as `running`.
`launchStartedProject` synchronously consumes the plan, sets the runtime to
`running`, notifies observers, rechecks admission, opens `RuntimeGate` and calls
`activateProcessor`. Ordinarily this passes the selected entry to the processor
and installs observers; `startProject` returns at launch. `CardProcessActor.activate`
selects the initial event via `correctionPending()` when native source is enabled,
before allocating the result promise, so a failed selection leaves no unobserved
promise. Allocation still precedes dispatch.

Child work enters only through an exact-parent
`PlannerChildControlPort` and invocation lease; provider code cannot choose parent
authority. Same-lease joins perform no target I/O. Dependency/status denial precedes
owner/processor creation. Natural release removes the exact relationship/map owner
before caller delivery. Root natural settlement requires no owned children and the
strict durable chain `[project]` before publication, with no post-publication scan.

When `enterSource` records a root refusal on an untouched clean parent,
`activateProcessor` sends the BLOCKED outcome directly to `settleResult`.
After the same root checks, it commits `git-workflow-blocked` (step `enter`)
and calls `releaseRootNaturally` without processor activation, provider turn,
postcommit hook or ordinary processor join. Only on this branch does `startProject`
await the prepared owner's existing settlement after launch. The settlement task
can return while a halt owns settlement, so task completion, committed bytes and visible
`stopped` are not substitutes for that promise. Only the matching BLOCKED result
yields `entry_refused` with that release's stopped state and summary.

If release notification throws after detachment but before resolution, the
refusal observer rejects the waiting root directly. As for other stale observers,
it joins a retained halt or starts containment for a remaining live Run without
attributing the stale failure to a current owner. With neither, it starts no halt.

The Planner control provider passes the child outcome to
`formatActivateCardResult`, which owns the compact outward activation payload.
The internal outcome and actor lifecycle settlement remain separate and unchanged.
Ordinary tool settlement projects and canonically serializes that payload; the
conversation result stores the settled content and its hash under the durable
operational result policy. See the [activation result contract](../spec/system-specification.md#activation-admission-outcomes-and-cancellation)
for outcome and summary locations and the meaning of tool success.

`CardProcessActor` is the sole `BaseActor` micro-actor and owns graph position,
accepted-by-node activation memory and task/consumer joins. `start()` assigns the initial
state before calling `onStateEntered`. If initial entry throws, `start()` checks
for fatal publication uncertainty first and otherwise rethrows synchronously.
`createOwner` has not yet constructed `CardActivationOwner`; there is no
actor-main failure latch or Supervisor notification on this path.

For every selected edge, including a self-edge, `BaseActor` assigns the target
state before calling `onTransition`. If that hook returns normally, it calls
`onStateEntered` with the same frozen `{ source, event, target }` object.
`CardProcessActor.onTransition` assigns ordinal 0 to the first node, whether
reached through a lifecycle entry or directly from ready for native Git
correction. Each node-to-node transition increments the ordinal exactly once,
including re-entry and return from correction.

In the main loop, engine invariant violations such as an unexpected nonterminal
event raise `InternalActorError`. A callback can throw any value. For either
kind of escaping failure, `BaseActor` checks for fatal publication uncertainty
first. Otherwise it latches the exact value, rejects current and future lifecycle
waiters with it, logs the failure once and calls `onActorMainFailure` once.
The loop never restarts. The hook rejects the activation only if still open
and notifies the Supervisor for that exact card and activation either way.

Ordinary node task rejection goes through `onFailed` and the code-owned
`execution:failed` event. By contrast, `trackConsumer` runs the node result
or failure consumer inline. A synchronous throw propagates immediately to the
loop, including when a claimed node interruption fails and the activation
itself was not interrupted. A rejection of a returned promise stays on the
promise path. In both cases the tracker retains the first consumer failure
before acknowledging delivery, even for a join already waiting on it.

Tracker and consumer ownership remain distinct from provider invocation
lifecycles. Tracker joins snapshot current work and deliveries. Activation
join selects the first failure in this precedence order: pre-join cleanup,
LLM joins in frozen actor order, tracker, lifecycle, retiring node, then
the final runtime projection update.

### Agent path and shared acceptance

`NodeExecution` owns record preparation and closure, acceptance gates and
terminal claim coordination. `AgentExecutor` prepares role, tools, node and
parent context, runs the conversation and corrections, and owns review capture,
freshness comparison and the reviewed-input check for later promotion.
Record modes/globs remain conjunctive: clean, continue/updated and selected
initializers require direct write; edit/Webfetch does not substitute. Entry performs
initializer/clean/continue work then captures actual head UUID/revision baselines.
Updated acceptance requires a different UUID and greater revision; effective
baseline0/draft0/empty content is ineligible.

`NodeExecution.closeAcceptedRecords` returns `acceptedRecords` in node
requirement order. Each entry identifies a required record's accepted version,
whether newly closed or already accepted. Other records written by the agent
also close on acceptance but do not enter that list. For `configured-outcome`
and `configured-pending-notifications`, `AgentExecutor.routeContext` takes the
agent handoff's URL array directly from the staged result, not from citations
in the summary or a fresh read of record heads.

#### Why review freshness is checked twice

A review can be current when accepted and obsolete when another node tries
to finish the card with it. `NodeExecution.acceptCandidate` checks current
review inputs whenever an agent node has `descendant_context`. The original
node's `require_unchanged_until_accept` flag controls the later promotion
checks, not that first comparison. A mailbox-only
card head change during review makes it stale. The same change after acceptance
doesn't invalidate promotion. Reaccepting even identical assignment text
changes the accepted identity and fails either comparison.

At entry and stale refresh, `AgentExecutor.captureReviewerPair` builds a
private snapshot from one call-local subtree projection:

- In order, starting with the reviewed card: card ID, immutable ordinary entry
  UUID/version and current card head UUID/revision.
- For each descendant, the review node's configured records plus that
  descendant's required bootstrap, deduplicated by name: card ID, filename,
  accepted UUID/version and record head UUID/revision. Missing optional
  acceptance is recorded as null, distinct from a missing head whose stamp
  is also null. A required bootstrap must have an acceptance.
- For the reviewed card itself: card ID, configured bootstrap filename and
  accepted UUID/version only. Neither an unaccepted draft nor writing the
  review or status changes that assignment.

Only the accompanying message enters conversation history. `reviewerContext`
formats an inventory; `on_demand` substitutes a fixed navigation cue. Identical
cues can accompany different snapshots. Capture is neither an atomic filesystem
snapshot nor authorization for a later operation.

**Can this review finish?** `AgentExecutor` captures a pair even when
`require_unchanged_until_accept: false`. For every captured pair,
`reviewerStaleReason` rereads and compares the whole snapshot, including
card head stamps. On stale correction with a re-arm
available, `NodeExecution` clears the written set, discards its open drafts
and prepares requirements again under the original node-entry baselines.
`AgentExecutor` then captures a fresh pair. The failed
settlement, selected notifications, refreshed message and correction append
together. Only `afterAppend` removes those notifications and installs the pair.
The same task continues. Staleness shares the [16 corrective re-arms](../spec/system-specification.md#exact-node-corrective-budget)
with plain text, malformed results, pending notifications and other violations.
[Reopening a failed child](#child-activation-after-failure) cannot extend that task.

The refreshed pair describes review inputs, not when the reviewer authored
the output. Discard changes the record head UUID and increments its revision
without changing the accepted document. After a draft write and discard,
`continue` leaves any accepted vN closed. Nonblank vN can therefore pass
`validateRecords` with `updated` even without another write. `clean` instead
opens an empty draft over vN, which cannot use vN to pass. When the continued
result passes all checks, `AgentExecutor` attaches the refreshed snapshot to
that result even if its `acceptedRecords` still points to vN.

**Can a terminal edge promote it later?** Only if the node named by
`latest_node` has `descendantContext.requireUnchangedUntilAccept` set to
`true` does `acceptCandidate` apply the snapshot comparison and the agent
path's pending own-bootstrap guard. `reviewPromotionViolation` recaptures the **original node's**
inputs and compares them with the accepted snapshot, dropping only the card
head stamps. Ordered ordinary identities, every included descendant record
tuple (including head stamps) and the reviewed assignment must still match.
Mismatch is an ordinary violation for the promoting node: obtain fresh review
or replan first, not automatic replay. On the native reviewed completion path,
applicability is checked after awaited writer settlement before source selection
and verification, and again before final effects.

Even a match cannot authorize accepting a different assignment in the same
settlement. Before terminal claim or close the agent path synchronously checks
whether a required candidate or another written record would close an open
own-bootstrap draft. That blocks this promotion and preserves the draft for
a configured nonterminal acceptance and fresh review. Other drafts, grants
and current/direct outcomes are unchanged. There is no general input stamp
or mutation registry.

#### Closing accepted records

After record, freshness, promotion and applicable descendant checks and any
terminal claim, `NodeExecution.closeAcceptedRecords` processes requirements
in declaration order. For an eligible open agent requirement it uses the exact
`closeRecord` return. For an already closed requirement it reuses the validated
`candidate.accepted` without another close. Both paths supply accepted URLs,
transition evidence and configured terminal exports without rereading the
requirements. Other activation-written drafts close next by sorted name.
Nonaccepted graceful finalization discards owned
drafts; ordinary correction retains them except for stale-review discard and
repreparation. First finalization failure stops at committed
prefix; uncertainty permits no next close/cleanup. Crash-lost free-draft ownership
is not recovered by discovery. `current` promotes the accepted result of this
visit, even on re-entry. `latest_node` looks up the latest result accepted at
the distinct predecessor in this activation. A graph path cannot supply a
missing result or bypass the original review node's applicability checks.
Ordered exports come from the terminal source in both cases. STOPPED re-entry
does not recreate prior activation memory.

Project assessment in `classic-typed` and `classic-git`
uses ordinary graph edges and status continue/updated gates: classic-shared specializes project plan/recover/review into
`assess-completion`, which receives pending recipient context and uses `replan`
for actionable remaining work rather than dispatching there. The project has no
`handle-notifications` node. An approved goal review with pending context routes
to `handle-notifications`; the path to completion then requires `admit_review`
and fresh independent review. Reviewed completion can
promote Reviewer result while exporting Planner assessment status and immutable
review citation. It is not a natural-language objective checker. Typed architecture
likewise uses component then system review as clean cycles of `review.md`,
passing immutable accepted URLs. With pending recipient context, system
`approved` returns to `draft` without promotion. Completion then requires fresh
component and system reviews even if the proposal is unchanged. Only system
approval without pending context reaches DONE, promoting the latest accepted
`draft` result and exporting the final accepted system `review.md`.
Typed test coverage-ready routes to verify, the sole successful terminal owner.
Other typed retries/research/data distinctions are selected instructions, not
template-aware runtime branches or persisted phase machines.
Prepared [role/node guidance](prompts.md#convergence-within-existing-role-decisions)
directs explicit result submission after current obligations, not readiness-only
status editing or waiting for downstream acceptance. Replan returns reconciled
remaining work to planning; native source_ready requests verification and saved-node
continuation, not product approval. Existing record, resource, pending-context and
exact reviewed-source candidate checks still own acceptance; prose adds no gate.

### Action path, output and advisory hooks

The explicit code-quality plugin supplies three contract1 actions through the same
finite owner. One packaged child imports native analyzer/config code; it emits
complete JSON to the host-owned capture and writes no artifact files. The owner
admits source paths for the actual caller, consumes only the settled host-selected
capture, then publishes fresh exact invocation artifacts synchronously. Publication
uncertainty reaches the existing fatal boundary; no child-side publication protocol,
registry or cleanup is added. Returned-text report bytes remain private until normal
NodeExecution output acceptance. Native tool grants are not implied by registration.

For both the Python action and its bound tool, the host applies exclusions
before handing the intended files to Ruff. `analyzeRuff` derives per-file rows
from native discovery and check results, not from the aggregate outcome.
The packaged helper passes those rows through. `quality-operations.ts` checks
that each intended file appears exactly once and no other file appears, then
evaluates completeness with the host's separate skip list. It counts `analyzed`
rows for `analyzed_files` even when an `ignored` row makes the operation fail.

`operation-contract.ts` checks qualified identities, contract versions and
reserved namespaces for builtins and declared plugins. It validates and freezes
the definitions before indexing them by ID with the workflow compiler's shared
read-only map factory, `immutableMap`. It is not a dynamic plugin service.
The shared schema-level operation identity owns the same
qualified grammar for compilation, lifecycle, execution evidence and API projections.

Execution envelope3 also has logical native start/finish and sequential command
start/finish rows owned by GitWorkflow. These carry actual native bindings and completed observations,
not action descriptors or provider turns. The existing complete execution reader
validates associations; work GC instead folds necessary unfinished associations and protects exact captures/private-index paths of
unfinished invocations, not completed historical producer provenance alone.
Incomplete attempts authorize no continuation. Evidence publication uncertainty
crosses the application fatal boundary before native follow-up or cleanup. This
contract does not enable ON before Supervisor lifecycle integration is complete.
Operation declarations select `null`, `command-stdout` or `returned-text` output
and exact artifact paths from validated configuration plus host invocation UUID.
The private run result separates completed bytes from flat routable values; it
does not confer record-write authority. `operation-routing.ts` resolves literal/factual/typed
predecessor inputs and validates strict bounded fields; first matching case owns
routing. It does not evaluate expressions, merge sources or replay log values.
The card `invokeOperation` wrapper appends entry/spawn/finish evidence. The shared
finite execution body owns the direct scope, actual process attribution, path
admission, return validation, exact declared artifact observations and completed
output. It takes no workflow binding or required card identity; a non-card caller
does not fabricate a card log or activation. Invalid
post-effect results are engine failures, not retry/no-effect outcomes. Actions
have no fake agent/session/tool call. Ordinary continue/exists uses accepted records.

The finite executor saves `waitForSettlement` for the launch ID and uses the
same ID for termination on timeout or interruption. Only when the command
deadline wins against settlement and interruption does `executeFiniteOperation`
call `recordTimeout()` on that launch before requesting termination. Only a fulfilled join
permits command routing or stdout consumption. After direct cleanup, one
detached launch snapshot supplies capture paths, output checks, provenance
and finish facts. If capture alone rejects, the executor records `unavailable`
without accepting output and rethrows the original error.

Only a compiled output-declaring action node's `output_record` grants direct acceptance into its
one declared nonbootstrap continue/updated record. Entry rejects drafts/captures
head baseline; after direct cleanup, command-stdout requires absent group+EOF+no
stdout error before one exact host-selected capture read (at most 1 MiB + 1 byte).
Returned-text uses separately validated copied bytes, never a plugin-selected
capture path or invented process. Strict UTF-8 preserves BOM/CRLF/trailing bytes;
NUL, empty/whitespace, oversized/nonregular capture fails. Cancellation/currentness
is checked before synchronous ordinary `acceptRecord`. Accepted format 6 embeds independent
content and exact action/output provenance; equal text may advance version. Shell nonzero,
signalled or timed-out complete captures can publish factual reports; later gate
failure does not undo them or turn them into workflow approval. Current/history/VFS
read the accepted artifact, not capture/log. The shared author union includes
agent, external-agent, runtime bootstrap/repair and action-output; typed observations
remain author-free and draft/baseline `content_author` is null.

`after_activation_commit` runs only after natural done/blocked/failed publication
and owner/halt recheck. Supervisor passes the returned committed snapshot/artifact,
not reread state or cleared node input. The tracked advisory run joins its matching
consumer before release. Ordinary hook failure preserves outcome; containment and
storage failures retain failure authority. Recovery/Stop/cancel/reopen/record edits
do not dispatch hooks. Actions/hooks share one processor-local nonagent in-flight
binding through raw operation, finite cleanup and matching delivery. Stop/cancel
selects cancel-and-settle before abort, even after process exit; no successor runs.

## Caller-specific tools and Analyst operations

Names do not grant authority. Provider-owned catalogs define immutable identities,
descriptions and scope-aware schema factories; compilation preserves ordered
references, real binding supplies vocabulary/parent/process context. Effective node
selection removes create only when no permitted child creation remains. The bound
surface supplies actual definitions/capabilities; generated strict `emit_result`
is appended separately.

`llmToolDefinition` and `nodeResultToolDefinition` use `zodToJsonSchemaMini`
in `contracts/zod-json-schema.ts` to describe inputs, not parsed outputs.
It projects an allowlisted subset of Zod 4 nodes, preserving field and
`required` order, descriptions, object and record `additionalProperties`,
and ordered `anyOf` alternatives. Optional, default and prefault fields stay
out of `required`. The projection includes explicit string lengths and regex
patterns, but not default values, numeric or array bounds, or implicit GUID
formats. Unsupported nodes fail conversion. `invokeTool` parses arguments
with the bound schema and passes the parsed values, including defaults, to
the executor. The provider schema never substitutes for that parse.

At catalog construction, `runtimeToolGroups()` selects the workspace binders
for each scope and passes that same `card` or `global` scope to
`processToolBinders(scope)` and `webToolBinders(scope)`. This fixes the
workspace, `run_command` and `webfetch` guidance for that scope. `AgentExecutor`
still prepares tools together with the role and node. Each selected definition
includes its own parameter help; it depends on neither a sibling offer nor
the caller having seen a previous request.

The generated `summary` field description states the runtime limit, but the
JSON Schema projects only a string with `minLength: 1`, not `maxLength`.
`nodeResultSchema` trims leading and trailing whitespace before checking that
the summary is nonempty and at most 2,000 UTF-16 code units long. A failed
check, like any other result schema rejection, enters the shared correction
loop on the same node. After the separate object check, `AgentExecutor` uses
`toolSchemaDiagnostic` from `tools/tool-api.ts` for schema failures. The helper
in `tools/invocation.ts` serializes the native `error.issues` array as compact
JSON with `z.util.jsonStringifyReplacer`. On re-arm `AgentExecutor` passes the
same string to `toolFailed` and `correctiveContinuationContext`.
The executor constructs an accepted, error or
pending-notification result.

Card direct-object authority comes from the selected compiled tool clauses and a
harness-bound activation card; global actors have no relative anchor. Each `get_card`
call selects the current target once for the requested section. Only a strictly
validated, linked live target triggers the card grant check, which precedes any
reads of direct children or declared-record metadata. A terminal tombstone returns
not found without a grant check. Card history, version, diff and record-body readers
instead check authority even for a terminal tombstone, after validating current
membership and the target's selected head and artifact but before reading historical
predecessors or record heads or bodies. If authorized, a tombstone remains available
for card history, version and diff reads but not for record-body reads. Missing,
unlinked and below-tombstone targets are absence, not denial; reached state is local
to that synchronous call. Inspection and collection consumers filter collection and
related-card rows with one canonical-membership relationship predicate before
projection and pagination. `get_tree` checks its root grant after reading the tree.
Card diffs select current and requested pivots in one
owner read, authorize that target once, and reject reversed pivots before historical
reads. `get_card` exposes scalar summary/workflow and paged authorized current
children and declared records; `get_card_version` exposes scalar summary and
paged stored child links, without resolving those links for current liveness.
Outbound `card`/`final_card` omit declared prerequisites. The common diff
projection preserves the boolean `deleted` row and excludes pending payloads;
packing and hashes use projected content. Planner parent
creation/order and child metadata effects, Analyst card mutations, Supervisor child
controls, native checkpoints and model-origin notification publication consume the
bound capability at their owning operation. Scope never relaxes immediate-parent,
activation, lifecycle, native-source or GC admission. External Analyst ceilings
intersect actual configured grants. Internal `notifyCard` publishers remain explicit
runtime operations, not model grants; authenticated operator read APIs remain
operator reads. Selected clauses are rendered beside bound tool descriptions.

Workspace tools resolve logical record versus ordinary workspace destinations before
content access. Record directories and searches pass the bound tool's clauses into
the canonical declared-record reader, filtering names and reached relationships
before selected heads/bodies, totals, cursors or metadata projection. Exact record reads,
current and versioned, pass the bound selection into the owning card reader, which checks
the exact target at its reached boundary before protected record or predecessor content.
Ordinary file reads, searches, writes, edits, patches and images require the
selected tool's workspace clause. For `cardwork:///`, and for `tmp:///` writes,
edits, saves and images, the actual named caller's card must match the selected
authority anchor; the address selects the target within the caller's project.
Neither tool selection nor a target record supplies a caller card. Named global
callers retain their admitted tmp text read/search routes, not the card-bound
operations. Existing path, secret, attic and native-source rules still apply.
`apply_patch` consumes patch text and admits every project destination before
effects. No-save Webfetch needs only tool selection for workspace authority;
saves require both its own destination clause and the selected write destination
clause before network access and freshly at final save. Global workspace adapters
preserve the bound global grants and existing Analyst audit; these routes do not
change operator admission.

`tools/workspace-provider.ts` binds `resolve_workspace_url` only through
`card:workspace`, with a workspace-only direct target and a retained
`observational_query` for the primary and summarizer. `tools/project-file-tools.ts`
checks the selected workspace authority and the fixed 32,768-byte successful
settlement budget. `workspace/vfs.ts` classifies the exact URL before record or
native-path dispatch; it resolves the lexical selection to native realpath bytes
and uses the lossless UTF-8 spelling for final containment, protected-path and
ordinary-kind checks and the result. Work and tmp private-prefix exceptions use
the intended floor beneath the real project, not the destination of a redirected
floor. These checks are local to the observation; they do not change `read` or
authorize a later command or file operation.

The canonical call is recorded before selection and validation. The selected
schema error is fixed at `tools/invocation.ts`, without entering the executor.
`redaction/tool-private-slots.ts` owns the outbound URL-slot decision used by
invocation projection, failed-provider diagnostics and context composition.
It preserves syntactically admitted locators and replaces rejected slots with
`[OMITTED_WORKSPACE_URL]`; malformed containers do not expose their contents.
The model copies use `{"url":"[OMITTED_WORKSPACE_URL]"}` for rejected arguments.
The Responses mapper applies its separate wire-encoding check to the native
item, not the projected visible mate. These projections do not rewrite stored
rows. Work GC independently treats eligible call URLs and executed successful
result paths as advisory and does not infer a reference from the returned file
parent.

Filesystem scoped paths share one segment encoder/parser: builders encode native
filename data, and parsers split raw query/fragment syntax before decoding segments
once. Workspace discovery constructs canonical work and system result URLs through
that builder, preserving literal `#`/`?` and their distinction from percent-escape
filenames. Filesystem resolvers retain raw component rejection and existing
containment/confidentiality admission; native result paths stay native, and logical
record identities and queries keep their own grammar.

`contracts/scoped-path-url.ts` owns the stricter exact `cardwork:///` codec shared
by VFS and work GC. The codec identifies the target card, area and native
components; it grants no access. `workspace/scoped-path-schemes.ts` checks the
caller binding and selected workspace grant. It resolves the addressed work
tree under the caller's project root without consulting linked card membership.
For cardwork it checks component visibility and ordinary file or directory
admission without symlinks. Own `public` and `tmp` writes can establish the work
root. Peer `public` and `tmp` writes require an existing ordinary target work
root, even for a linked card; either caller needs the existing ordinary named
checkout for a `repos` write. The admitted required prefix, when any, goes with
the resolved write path.

`workspace/vfs.ts` shares raw-name admission for cardwork listing and
traversal: names must round-trip as UTF-8 and encode
as canonical segments before joining; visibility and no-follow type checks are
separate. Whole result locators use the exact admitted components, independently
of relative match paths. Raw content admission remains separate from discovery.
VFS also routes lexical image resolution to the tmp caller and target-ID checks
without admitting `cardwork:///` as an image form. `tools/project-file-tools.ts`
owns file write/edit effects and preserves the admitted target in their receipts.
When a write has a required existing prefix, the writer creates missing parents
one at a time strictly below it. A removed prefix is not recreated, but this
does not protect against general external path races. If an admitted write or
Webfetch save fails after creating parents below the prefix, the writer does not
roll them back. Webfetch admission before the request creates no directories;
the save re-enters the write gate. A receipt names
the target without changing caller attribution. GC uses the codec to interpret
the explicit target independently of the caller anchor, not for VFS grant or
content admission. Existing selection, protection and unreached-work rules
still apply.

Both `edit` bindings in `tools/workspace-provider.ts` use
`editWorkspaceInputSchema` to reject an empty `old_string` before execution.
The target owner computes the edit after admission: `editProject` reads the
UTF-8 file, while `mutateRecord` in `application/record-mutation-service.ts`
uses the current effective record content. Each splits once on the literal
search text, checks the match count against `replace_all`, then joins the
parts with the literal replacement. The file writer writes even unchanged
text. The record service rejects blank or unchanged results before opening
or editing a draft or calling `acceptRecord`.

Card record tools pass mutation requests through a bound activation-local
record-mutation port. Supervisor consumes the actual live node ordinal, agent and
activation anchor before the record effect; the service then consumes fresh linked
target state and scope/name clauses together. Self writes remain drafts (including
configured self bootstrap); nonself writes accept matching inactive records without
entering caller draft tracking. Target ownership, pause/settlement, cancellation,
halt, GC collection and native operations remain admission blockers. Only a known
nonself acceptance can change target BLOCKED to CHANGED; other eligible resting
statuses remain. Known later lifecycle failure returns partial propagation, while
publication uncertainty permits no follow-up. Accepted-record6 records factual
card-agent origin; the current conversation contract carries strict `card_acceptance` results. Record
head3, global OperationAuthor, app/provider evidence and action/internal publishers
remain distinct and unchanged.

Analyst edits reach `mutateRecord` through `AnalystRecordMutationImplementation.edit`
and use direct acceptance. Unlike draft edits, which update only the record
head, both Analyst and nonself card edits publish the immutable accepted
document, then the head selecting it, before propagation.

`invokeToolForLlm` is the required complete LLM-context boundary; only
`ConversationLLMActor.toolInvocationContext` constructs that context. External
execution has its own invocation UUID/principal/owned signal, never a fake lease
or conversation. Direct non-LLM invocation may be context-optional. Expected
input/discovery errors convert only at their owning boundary; exact cancellation
is identity with `signal.reason`, while returned results remain known facts.
Unclassified I/O, canonical/invariant failures, missing MCP installation and
publication uncertainty escape unchanged.

Analyst natural-turn completion is distinct from caller delivery and shutdown.
The session retains the actual tracked consumer promise, then awaits the original
producer and joins that exact naturally closed turn tracker, accepting only a
joined outcome. Consumer projection and delivery finish before this boundary;
handled producer failures still reject it. The runtime's wait creates no absent
session and does not cancel work or close the reusable LLM lifetime admission.
The latest completion remains observable until the next accepted turn replaces it;
publication uncertainty is observed through the fatal port even without a waiter.

## Work GC ownership

For what may be removed, see [selection and deletion](../spec/system-specification.md#work-gc-selection-and-deletion);
for how to proceed, see the [work GC runbook](../runbook/work-gc.md).
The implementation separates [reservation and hold](#reservation-and-supervisor-hold),
[projection and selection](#work-gc-projection-and-collection),
[online delivery](#work-gc-transport-and-settlement) and [offline exclusion](#offline-collection-and-release).

### Reservation and Supervisor hold

`src/application/work-gc-operation.ts` reserves through the application’s
`runWorkGc` and supplies inventory and collection callbacks. Inventory can run
alongside normal writers; it grants no deletion authority. Only after inventory
does `src/runtime/actors/supervisor-runtime-api.ts` coordinate exclusion.

Work-GC maintenance uses one private Supervisor hold, not a new public runtime
status or additional lifecycle lock. Running/paused entry retains the same existing
Run; genuinely stopped entry requires null Run identity and no activation/prepared
launch/cleanup/ownership transition, and creates no gate waiter or activation;
independent HTTP MCP lifecycle or reconciliation activity refuses before pause.
The hold denies new Analyst ingress and Start/Resume, while accepted tools finish
under their existing owners. Collection awaits actual gate parking, Analyst
consumer completion, external operations including receipts, and the cancelled
Oversight check. Unresolved activation/interruption ownership, including any pending
native `sourceTask`, refuses collection without cancellation, checkpoint or Git replay.
Native global source-write guards continue to reject writes under the hold, even stopped.
The collecting phase denies activation and notification mutation; it never opens
the gate. Cancellation stops waiting, not accepted Analyst work. Stop, close,
restart and natural run settlement defeat restoration. An ordinary Pause, including
an accepted Analyst tool's Pause, withdraws restoration even if already paused.
Only the hold owner may restore its own pause on the same run; a cancelled pending
pause cannot leave a late parking callback behind. Paused/stopped entries never
auto-resume. Maintenance has no elapsed deadline; collector loops cooperatively
honor cancellation before further effects and settle before hold release.

The application owns the single in-flight GC task across inventory and maintenance;
application shutdown cancels and joins it within runtime cleanup. The server's MCP
lifecycle ingress counts complete returned manager promises, including post-stop
continuations and cleanup, and delivers publication uncertainty before decrement.
Manager/runtime continuation admission is unchanged. Surviving MCP handles or
unexplained activity refuse collection. Process protection observes the existing
group registry independently of presentation retirement: any uncontained group
requires retaining all work; remaining presentation capture directories are
protected even when only stream drainage remains. These observations neither scan
processes nor certify effects of external programs.

Inner MCP runtime operation sets and reconciliation tails are settlement-only,
not evidence of complete lifecycle success: restart may still start after its stop,
and failed startup may still be doing final cleanup. The whole HTTP ingress count
therefore remains active through the actual returned manager result, including
disconnect; GC refuses that overlap before pause rather than joining the inner set.
Accepted Analyst/card/external continuations remain allowed during settling and
are covered by their enclosing owners. Residual activity refuses collection; a
structured failed tool result does not prove containment or a safe write footprint.

### Work GC projection and collection

The collector in `src/workspace/work-garbage-collector.ts` performs yielding
synchronous work-only inventory and one shared preview/delete selection loop. Under
the applicable exclusion, persistence owners project the fresh current linked graph,
configured current segments, selected records (baseline/draft and latest accepted),
pending messages and necessary unfinished execution evidence without initialization or torn-tail repair. Only
GC may discover names one level deep in reached active-card record roots; exact
head filename round-trip precedes GC-only owning reads. Previous slots, accepted
siblings and reserved publication temporaries are not inspected. Exact alias
metadata may protect work without outside-work discovery. Fresh candidate identity,
size, timestamps and protection checks immediately precede the final effect switch:
would-delete attribution or unlink plus directory durability. All directories stay.
No persistent inventory/report, new durable family or format bump is introduced.
`readWorkGcCard`, `readWorkGcNotification`, `readWorkGcRecord`,
`readWorkGcConversation` and `readWorkGcExecutionPaths` own these narrow reads.
After handling tombstones, `readWorkGcCard` projects only `status` from the
selected `artifact.card.lifecycle` using `cardStatusSchema`. Missing, malformed
or unknown status at use refuses before selection (`collection_failed`, null
result, subject to cancellation precedence). `inspectWorkGcCanonicalState` pairs
status and horizon once per reached live ID in a call-local map. Status does not
prune traversal: excluded cards and configured global conversations still supply
references and undergo required checks. Even an inventory with only global or
excluded-card files older than the cutoff triggers marking.

Conversation envelopes and row kinds must be decoded; the execution owner folds
start/process/finish associations to select unfinished paths. Unneeded valid-JSON
fields are not full-schema validated. Online collection retains normal effective
configuration loading and comparison with the running composition;
`workGcOperationalInputs` selects executable dependencies rather than recursively
feeding raw workflow and model/provider metadata into marking. Compiled action
projection omits `shell.run` scripts for both node actions and the hook, while
keeping other inputs. Prompt paths are marked; prompt content is not read merely
for marking. Ordinary configuration and composition checks still apply.
Retention projection and ordinary validation are separate. `persistence/work-gc-protection.ts`
projects necessary semantic payloads from the current segment: effective summary,
retained protected instruction contents and source rows. It neither reconstructs
conversation history nor imports provider composition.
Current card/notification bodies and selected baseline/draft/latest accepted record
content contribute roots; historical content and observation/provenance wrappers do
not. GC does not traverse predecessors or old segments, or validate unrelated hashes,
provenance and schema fields. Required JSON, selections, framing and associations
must decode; ordinary readers remain strict. Only unfinished execution
artifact/capture selections contribute execution roots; authored-output provenance
alone does not retain its producer's captures. Existing process and operational
owners retain their protections. `inspectWorkGcCanonicalState` selects what to
project; `markCanonical` sends `content` and `conversation` to the collector's
advisory resolver with the originating card ID or a global origin. Its
`operational`, `dependencies` and `path` callbacks keep their existing
execution/project bases or exact operational paths.
Current conversation projections give producer-owned slots one meaning: content,
whole address or scoped matcher. `readWorkGcConversation` and
`inspectWorkGcCanonicalState` forward them without re-lexing consumed slots,
joining calls to results or rerunning tool admission. The resolver, not the
projection, supplies the card work root and `tmp` as implicit advisory bases,
or no implicit base for a global origin. It admits exact lexical and resolved
advisory paths by native components under `work/cards/<valid-card-id>`, mapping
the actual work-tree spelling back to lexical inventory paths for an alias-spelled
project root. An alias can name a concrete card target even when its lexical
spelling is outside that tree. Only concrete descendants can be marked; the
card root and its reserved `tmp`/`processes` roots are scope only. Global stash
and capture URLs do not mark global bytes. Operational callbacks and process-owner
capture parents retain their separate global and root-valued authority;
commissioned Git source filters do not become whole-project dependencies.
The minimum current compacted-genesis timestamp across unique configured card
sessions is the card horizon; an empty set, empty session or ordinary or restarted genesis
gives no horizon and protects that card's whole work area. Its content can still
mark concrete paths in another specific card. Eligibility uses mtime against the
horizon and optional cutoff, while ctime remains part of fresh identity checks.
`readWorkGcConversation` projects retained instruction contents and later
semantic rows from a restart, with no summary or horizon until compaction.
References left only in earlier segments no longer mark even another card's files.

`collectWorkGarbage` joins each candidate's physical owner to the fresh map only
at final selection, for preview (including offline listing) and delete alike.
Whole-work protection counts first as `retained.protected`; no partial map can
authorize deletion. Otherwise an all-recent inventory skips marking and counts
as `retained.recent`. Empty inventory also needs no marking. In the normal pass:

* Global files count as `retained.protected`; unreached or tombstoned card files
  count as `retained.opaque`. A reached card, including `project`, must itself
  be `done` or `cancelled`. Other statuses, resolver protections, absent horizons
  and mtimes at or after the horizon count as `retained.protected`. Policy
  exclusions do not set `first_global_protection` or create resolver marks.
* Remaining files must predate any supplied `before`, pass fresh identity checks,
  meet any inclusive size floor and still be needed if a target was set, in that order.
  Selection proceeds by mtime then path. All observed logical bytes count, even
  those excluded from selection, so the target can be unattainable.

Known shell command/script sources and explicitly shell-labelled Markdown fences
are excluded from inference, but literal non-shell arguments and unlabelled prose
retain their ordinary inference. Needed files on eligible cards may be deleted
if they have old mtimes or only shell references.
The complete pure process-result validator and settlement projection live under
`contracts/process-result-validation.ts` and `contracts/tool-result-projection.ts`;
runtime composition keeps its existing semantics and shares that validator. Completed,
fully inline process streams need not retain capture URLs. Projected URLs for
running or incomplete streams give no advisory mark to global captures, which
are excluded from selection even after process retirement.
Historical-only attachments on eligible cards can disappear
after explicit deletion without changing canonical history.
Nested values and text tokens cooperatively yield every 256 visited items; individual
file reads, JSON parsing and regex operations remain synchronous and indivisible.
Call-local protection sets test candidate ancestors through the work root rather
than scanning every mark for each candidate.

Glob inference is owned by the collector's reference resolver in
`src/workspace/work-garbage-collector.ts`. The yielding depth-first inventory walk
records call-local bounds for each admitted directory in both the regular-file
candidate array and the file-and-directory entry array. The arrays exclude the
work root, symlinks, opaque entries and reserved `.saivage-tmp` names.
Deletion candidates and `observed_count` remain regular files only.
Extraction pairs a structured `directory`/`cwd` scope, or a bounded same-line quoted
`directory`/`pattern` group in prose, with its `pattern`, consumes that metadata once and
resolves the scope through the same metadata-only resolution used by exact paths.
The collector and project glob tools share `globToRegExp()` from
`src/workspace/glob-matcher.ts`, not the same match inputs. GC resolves the effective
scopes by composing the fixed prefix with each bounded lexical and resolved base
before checking specific-card containment for advisory matchers. The useful-file
probe and distinct-entry count use only coalesced `inventory.subtrees` spans for
those normalized inventory directories; a missing subtree contributes no range.
Overlapping spans do not merge the matching bases: each relative name is checked
against the applicable effective scopes, excluding the scope itself by path
identity. Project-wide inventory is unchanged. Only operational matchers can take
the full-range branch of `globSpans`: the work root, an ancestor, or an applicable
overlapping non-normalized spelling can still require both full arrays.

For operational full ranges, the usefulness probe and entry count share the
prepared `wideGlobPredicates` matcher.
For normalized absolute scopes, it checks a separator-bounded native prefix and
passes the suffix as the relative name to `normalizeRel()` before matching.
Other scope spellings keep their original containment and relative-path
semantics, without replacing lexical scopes with resolved aliases. Exact
scope-string equality is still excluded; a differently spelled path can still
match at an empty relative name.

The probe stops at the first regular-file candidate not already protected by the
resolver, strictly older than `before` if supplied, that matches directly or
through a native ancestor. In a full-range probe, each file's exact protection
mark and direct match remain independent checks. The probe lazily reuses only
the last native parent's protection and ancestor-match results. These results
reset on a change of parent and do not carry over to another glob. A full-range
miss still visits every candidate: the number of visits is linear in the
candidate count.

Neither owner eligibility nor horizon filters the probe or the count.
Without a useful candidate, GC skips counting, so newer matches alone do not
gain protection from the glob. With a useful candidate, GC separately counts
distinct matching paths in the observed file-and-directory entries across all
effective scopes, including recent, already protected and administrative
matches. Recent concrete matches can receive marks even though they could not
open the count.
Both scans run cooperative checkpoints on visited items only. Zero matches add
nothing; at 51 distinct matches GC discards the entire glob contribution before
marking. For 1–50 matches, GC applies the concrete in-card mark rule for advisory
matches; a marked directory protects its subtree. Operational marks retain their
existing authority. A complete search receipt contributes independent address
suggestions as received; it does not feed that count.
Neither a receipt nor a directory scope supplies a blanket subtree mark.
There is no second filesystem walk, outside-work enumeration, persistent cache
or saved selection; newly appearing files are not collected.

Explicit structured path fields pass their entire exact value to reference handling
before prose extraction. Recognized `project`, `system`, `work`, `tmp` and `file`
URIs remain eligible independently of native single-quote boundaries, including
nested query references. Free-text extraction uses matching backtick, double-quote
and single-quote delimiters, preserving JSON double-quote escape decoding and
the independent bare-token/Markdown-link passes. Content prose needs a complete
slash-bearing path or supported locator; quotes alone do not admit basenames or
naked wildcards. Inferred quotations containing decoded CR or LF are inspected
as text, not promoted as one
filename/path; recursive decoded-text inspection still extracts nested concrete
references, including quoted paths with spaces. The same multiline boundary applies
to all inferred quotations, not exact structured path values. Native single-quoted
filenames require no adjacent Unicode letter, number or underscore outside either
delimiter; word-internal apostrophes remain filename content. Standalone quoted
space-containing paths are recognized, but language literals such as
`open(r'data/with space.txt'r'')` may miss the complete filename. This deliberate
heuristic can expose old needed work to later deletion; no probability or age-based
safety guarantee is claimed. Filenames containing line breaks may be missed when
mentioned only in free text. A complete untagged display can also be lossy:
the resolver preserves applicable bounded locator and literal native
interpretations, not a reconstruction of producer bytes.

`src/persistence/work-gc-protection.ts` projects successful save addresses
from the producer's fields: `write`'s `data.target` and, for a `workspace_file`
Webfetch save, `data.saved_as` and `data.write.data.target`. Each is advisory
regardless of execution evidence. The projector skips missing or non-string
values without searching inside them, and keeps independent content. It uses
`destination_kind` to distinguish `project_relative` native paths from
`cardwork_url` locators. `WorkReferences.conversation` never reinterprets a
bad tagged cardwork locator as native text, prose, a fragment or a matcher.

Exact resolution preserves applicable lexical and known resolved marks. A
missing suffix below a known ancestor can still be bounded. Errors in
`realpathSync` or its `ENOENT` fallback `lstatSync` can leave a resolved address
unknown. For a receipt, GC keeps any bounded lexical mark and processes the
other fields independently, without guessing an alias target or reconciling
different Webfetch addresses. Only an unbounded recognized operational
dependency triggers unresolved-scope refusal before selection.
Unexpected exceptions propagate; this reference boundary does not catch
projection, inventory, candidate or publication failures.

The resolver records one call-local first global mark. Callbacks carry source
labels without extra reads; origin, not label, sets retention authority. Later
marks cannot replace the first. A sufficient global mark stops remaining
extraction and metadata resolution without bypassing cancellation or certifying
history. No parallel writable retain-all flag or durable registry is needed.

### Work GC transport and settlement

`collectWorkGarbage` in `src/workspace/work-garbage-collector.ts` owns
deletion notices for both entry paths. Only after unlink, parent fsync and
close succeed does it accumulate count, logical bytes and bounded examples
by physical owner in first-confirmed order, before progress or another yield.
The map is local to this call. Neither notices nor cursors are retention roots.

Cancellation or first ordinary failure stops selection. Still under the hold
or offline lock, completion and ordinary interruption both call
`publishWorkDeletionNotices` once for a nonempty confirmed prefix. No other
GC path consumes the feed. `result.deletion_notices` then distinguishes
`published` from `failed`; known failure retains the counts and first cause
in `WorkGcInterruptedError`. The application and CLI share the strict result,
not the map. No transport publishes or reconstructs notices. Uncertainty
during removal or publication dispatches directly to `context.fatal` before
any further settlement, even after earlier successes.

`src/server/routes/operator-work-gc-handlers.ts` connects the admitted request
to the application and handles disconnect. `src/application/work-gc-progress.ts`
maintains observation independently of stream delivery. See the
[POST and result contract](../spec/system-specification.md#work-gc-request-and-result)
and [GET status](../spec/system-specification.md#online-work-gc-status).

`POST /api/runtime/gc-work` is an operator-session operation; CLI delegation uses
only the verified live lock endpoint/auth, with no fallback after delegation failure.
The offline-only `--list-files` flag is not part of that request and refuses a
verified live owner before any HTTP request.
The application reserves its call-local completion task synchronously and attaches
one fresh RAM status reader to each admitted online GC. Duplicates fail before
stream headers without replacing that reader. Reservation is not the Supervisor
hold: deferred inventory still permits normal writers, and only the later hold
owns settlement and exclusion. `getWorkGcStatus()` copies the current bounded
snapshot synchronously without Supervisor ingress, project reads or transport
backpressure. Ordinary settlement clears the reservation and reader after any
hold restoration, before terminal delivery. The GET neither owns the task nor
controls it.

Existing work owners update the timer-free reporter in their normal loops. The
online reader works without a POST subscriber. Projection starts and sampled
reference visits update the diagnostic snapshot without emitting POST frames or
resetting the stream throttle. Ordinary sink errors disable only the optional
sink. The fatal publication-uncertainty path bypasses reporting and cleanup
including status clear, even with an injected throwing fatal port.

The POST registrar uses a Node NDJSON stream.
Pressure drops optional writes, with no latest-snapshot queue or collector
wait; a false write is accepted, never resent. Owner completion and hold release
precede terminal transport drainage. Disconnect cancels only this invocation and
ends blocked transport waits; listeners are call-local and removed on ordinary
settlement. The browser-safe incremental decoder is shared by Node/web clients;
it validates MIME, byte limits, UTF-8, schema/order and terminal-plus-EOF. Parse/read
failure cancels consumption and releases transport resources without retry.
Its call-owned Undici dispatcher disables header/body deadlines, retains finite
connection establishment, follows no redirects and retries nothing; other runtime
requests keep their existing transport. Body transport failure differs from malformed
frames. The dispatcher is destroyed on completion/failure; CLI SIGINT/SIGTERM
forwards cancellation to the single request. Progress and offline prompt/disclosure
use stderr. Normal CLI stdout is one final response JSON line after
settlement/release; offline file listing is the exception below.
Default and explicit online preview require the same hold as deletion but no backup prerequisite
or collector writes. Known effects and accounted estimates are bounded response
data, not whole-work or physical-space guarantees. Deletion uncertainty reaches
the nonreturning fatal boundary before report, cleanup or hold release. The
[runbook](../runbook/work-gc.md) owns explicit preview-first adoption and cancellation.

### Offline collection and release

Only a missing lifecycle lock selects `src/cli-work-gc.ts`'s offline owner. Exact
interactive maintained-quiescence acknowledgement precedes bound lifecycle acquisition
and generated reads. This owner loads resolved inputs and shares operational projection,
response construction and the strict collector, not server/init/recovery infrastructure.
Empty process protections rely on that operator assertion, never inferred containment.
Online comparison also includes compiled Git policy. Candidate/mark sets remain call-local;
each effect requires fresh at-use checks under the applicable exclusion, never a saved
selection. Signals during offline collection abort cooperatively;
actual settlement and successful release precede result output. Lock release checks
ownership before unlink, then performs unlink/open/fsync/close sequentially. Any error
from unlink onward is publication uncertainty, dispatched immediately through existing
fatal ports in app cleanup, async initializer, repair and offline GC, before later
cleanup/output; no close follows failed fsync and no release retry is allowed.

Only offline `--list-files` supplies a call-local array to the collector. The
collector adds each dry-run path at the final selection count, not during
inventory; progress, response and status remain path-free. The CLI owns escaping
and checked, line-by-line stdout delivery of completed selections, only after
successful release, prompt closure and removal of the collection signal handlers.
Ordinary process signals can then interrupt delivery without holding GC open or
retracting a written prefix. The CLI attempts the unchanged response JSON on
stderr, for completion only after stdout succeeds. The advisory stderr error
listener remains installed for list delivery and process exit; it can absorb
late sink errors, not guarantee drainage. Neither the array nor transport output
is a saved selection or part of the operator API. See
[offline file listing](../runbook/work-gc.md#list-selected-files-offline).

## Structure and records

Planner controls here denote the parent function (Manager in `lean`).
Planner create/edit/cancel/activate/reopen is exact-parent scoped; Analyst
global maintenance is different. Shared `reopen_card` spelling has different input
(`card_id` versus `cardId`), readiness, result and propagation. Planner reopening
proves active/open parent before target I/O, permits ownerless done/failed direct
child and publishes changed once, without ancestor propagation, audit, notification
or activation. Separate activation consumes the child's configured entry. Analyst
intervention-ready reopening uses ordinary changed propagation. A new project Run
is a separate Supervisor admission, not part of either reopening operation or
within the Planner's authority. A settled Planner cannot provide fresh admission
for its children.

Planner creation infers the parent from the session; Analyst creation names its
parent and rejects a running parent. The workflow compiler derives each node's
`childCreationTypes` from the parent's permitted child types and the create grant,
independently of activation. `effectiveCardNodeToolReferences` omits `create_card`
for an empty set. When selected, the Planner binder passes the ordered set to
`createPlannerCreateCardInputSchema`. The same bound Zod schema drives provider
JSON Schema projection and local argument validation. `CardService.create` still
reads the current parent and enforces workflow and depth admission, including
the leaf requirement at depth twelve.

Planner `edit_card` requires `card_id` and `title`. The provider checks immediate
child scope and authority. `CardService.editCard` checks status before discarding
an unchanged title. For a genuine correction on BLOCKED or FAILED it publishes
CHANGED, rereads the child and then publishes the title update. These publications
are not atomic. Neither amends the brief or activates the child.
The Planner decides when usable inputs support explicit activation of an eligible
immediate child. Sibling order does not dispatch work.
Planner cancellation delegates to the Supervisor without a subtree preflight;
Analyst cancellation checks its target and subtree before delegating to that
same owner. Deletion is separate and requires intervention readiness. The Analyst
adapter checks explicit targets in input order, rejecting `project` and checking
exact live existence before authority. It does not walk subtrees or check grants
on implicit descendants. Only after all explicit targets are admitted does it call
`CardService.deleteSubtrees`, which owns the running veto and tombstone publication.
Neither Planner nor Analyst has a live sibling reorder binding.

Pure cards status predicates serve precise operations, not a universal terminal
taxonomy: create/notifications admit backlog/changed/running/blocked/stopped;
cancel excludes done/cancelled; Analyst record edits preserve backlog/changed/
running/stopped, reopen blocked/done/failed and reject cancelled. Descendant
completion is done-or-cancelled. Projected operator
actions do not substitute for caller admission.

Record mutation consumes canonical relationship, same-clause name and every required
tool at use before record definition/state reads. Self card-agent writes draft;
inactive authorized nonself and Analyst writes directly accept with open-draft
conflict. Webfetch intersects its own destination and write grants pre-network and
freshly at publication, never retaining preflight authority. Invalid/historical
mutation targets return content-free typed rejection.
Current URLs are reusable mutation targets; immutable accepted URLs are evidence.
An authorized parent amendment (Manager in Lean) to an inactive child's `brief.md` uses the current
record URL. After direct acceptance publishes, the Supervisor callback changes
the exact target child to CHANGED if it is BLOCKED. It leaves other eligible
statuses unchanged and does not change ancestors or send notifications. An
ordinary propagation failure after known acceptance reports a partial result,
not proof of CHANGED or no other effects.
Publication uncertainty instead reaches the fatal boundary without follow-up.

Analyst record-edit propagation is distinct from the Planner callback and from
generic Analyst reopen. For Analyst record edits, target and ancestor reopening and
notices depend on precise source status and stop at the first running ancestor.
Fresh 1000-character summaries with protected paths masked become ordinary `card_changed` notices;
no dedup/retry or delivery guarantee is introduced.

## Internal and external Analyst callers

`application/analyst-operation-surface.ts` composes one shared policy surface,
independent of `AnalystSession`. Required-tool conjunctions use the actual selected
subset; omitted external tools cannot be borrowed. The application bundle invokes
owners once under audited lifecycle timing: ordinary intervention mutations assert
readiness immediately before mutation; prepared mutations prepare first; record
Webfetch uses the two admission boundaries above; runtime cancellation, normal
notifications and permitted nonrecord write/edit do not require intervention-ready
runtime. No post-effect cancellation/readiness check repeats known effects.
Best-effort propagation failure retains principal success/audit ok with partial
report. Retained `card.reorder_child` rows describe past settlements, not current
audit authority. Audit coverage excludes shell/patch/nonrecord
Webfetch effects and is not every filesystem change.

Workflow compilation supplies configured Analyst tool references. External startup
selects exact configured names; composition passes that selection to the shared
surface, which binds the selected references and their global grants without a card
anchor. For equal grants, internal and external Analyst callers receive the
same bound help, even when the external selection contains just one tool.
The listener lists those bound definitions and routes calls through the
external operation owner; invocation validates the bound schema before execution.
The external subset is selected grants, not six registered tools. Optional tools
still require their configured grants and binding prerequisites, and native-Git
global restrictions remain in force. A stale `reorder_child` name in the startup
selection rejects the list before listener admission. An actual SDK request to
that name on an admitted listener is instead rejected before execution and can
produce an unsupported-call receipt, not a successful mutation audit.

`config/analyst-mode.ts` freezes internal(default), external or both startup choice and,
for external/both, the concrete MCP host (default `127.0.0.1`). External uses a separately
authenticated project-digest endpoint in `server/analyst-mcp-server.ts`, bound to that
resolved host and its independent MCP port, never to the operator host. The same resolved
host and port derive the printed endpoint and exact accepted Host authority. Request-local
stateless SDK transports serve each call. The
application external-operation owner holds in-flight joins and an app-lifetime
direct process scope across calls, not request-socket lifetime. Disconnect does not
cancel/replay; project Stop leaves listener alive, App close contains it. Both
permits concurrent operations, not shared chat or lease. External-only preserves
strict internal history and disables internal submission before ingress/provider.
Principal identifies credential use, not verified client identity. External images
return call-local normalized bytes; only real LLM settlement publishes PNG selections.
Known settled body-free app-log receipts contain no args/results/start journal or
provider transcript and prove neither complete audit nor delivery. Full protocol,
headers/tool subset and restart confirmation recipe belong to
[inbound MCP](../runbook/mcp.md#external-client-to-analyst).

## Conversations and settlement

Stable session identity is `agent:<name>:global` or `agent:<name>:<card-id>`;
activation and source-input UUIDs are separate. Every logical call/repair/
continuation uses a fresh source UUID S; tool rows derive `${S}:tool-call:${T}` and
`${S}:tool-result:${T}` from provider call T. Repeated T across source inputs is
not one exchange. Persisted invocation/source sessions must agree before hooks and
provider use. Internal summary is the explicit nonpersisting exception with
distinct invocation/evidence identity and canonical source attribution.

`ConversationLLMActor` is a direct purpose-discriminated phase owner, not BaseActor,
topology/event pump or actor lifecycle. Only autonomous card purpose owns the
RuntimeGate. Its deferred raw callback checks captured lease **at entry** before
supplier/compaction, not only when scheduled. Provider completion, canonical writer,
tool parking/result, child lease and terminal handoff each retain exact owning
input/currentness; no mutable latest-input registry exists.

`llm-provider-attempt.ts` checks executable and private material and classifies
the original Chat finish. `invocation-service.ts` carries `chatFinishControl`
separately from the possibly hidden presentation. Before logging primary output,
`ConversationLLMActor` checks finish against shape (calls require `tool_stop`
or `absent`; `tool_stop` requires calls) and applies `contracts/tool-turn.ts`
to the entire array. A parsed conflict or invalid group links one `model_issue`
to the successful attempt, not a transport retry or a dispatchable prefix.
Summary validation stays in `compaction/summarizer.ts`.

The actor parks one immutable `ToolTurn` with ordered slots for the same
source input, including original arguments and per-call policies. Only after
`llm-delivery-log.ts` appends the whole declaration and the actor publishes
attempt evidence linking the ordered visible IDs can `tool-batch.ts` dispatch.
Card, Analyst and Oversight retain their own terminal decisions. Each entry
checks current authority and uses the exact turn and slot objects, not a
reusable provider ID. Only the current serial slot's frozen invocation context
can acquire a process, external or child wait. Each `activate_card` gets its
own lease; release and result publication precede the next authority check.

The `classic-typed` and `lean` role guidance on grouping independent reads
and searches within one assignment is not a scheduler. A single response
can request more calls than the driver can run concurrently. Even in a mixed
turn, `activate_card` runs alone as a barrier.

`workspace-provider.ts` opts bound filesystem `read`, `grep` and `glob`
into `concurrentRead`, not logical records or ambiguous inputs. The driver
starts at most two consecutive eligible observations and joins both before
advancing. These are active reads, not waits. `project-file-tools.ts` opens
the admitted file synchronously and reads bounded chunks asynchronously on
that descriptor. Saivage persistence remains synchronous. No other dispatch
overlaps within the turn.

The driver buffers only the current wave and publishes results in request
order. A failed outcome or `stopAfterChild` from a non-`done` activation
preserves started peer outcomes and rejects untouched slots before execution.
This child decision belongs to the producer, not a decoder of historical data.
`publishToolWave` does not rearm. Only the final continuing `appendToolWave`
prepares one fresh input, appends results and hook rows together and, while
still authorized, runs post-append work and reconstructs context once.

`tools/invocation.ts` defines `toolSchemaDiagnostic`, shared by `invokeTool`
and `AgentExecutor`. Before settlement it serializes `error.issues` with
`z.util.jsonStringifyReplacer` and no indentation. For external calls and
`resolve_workspace_url`, `invokeTool` returns fixed text on schema rejection
without rendering the issues. Replay does not reformat stored errors.

Privately tokened nominal tool outcomes cross one settlement owner.
`settleToolActionOutcome` projects opaque data that can contain transient JavaScript
values, constructs a strict success/failure result (optional `guidance` on either,
ordered `content` only on success) and serializes exact canonical bytes. Native MCP conversion uses
mapper-validated JSON directly but does not bypass this shared settlement.
Domain applied/rejected maps once; Webfetch write data does not nest a second
envelope. Corrective continuation builds final results plus
fresh-input continuation rows in one append; only post-append callbacks remove
notifications or install refreshed Reviewer context. The result retains old
parked source/call identity. Live Analyst transport receives that complete settled
result unchanged; current/history readers use strict wire values, not nominal
producer outcomes. Arbitrary old result data remains opaque.

`ToolExecutionResult` and synthetic settlements can carry a trusted render
of outbound-safe prose, separate from returned data. `settleToolActionOutcome`
checks spans against the parsed result's decoded guidance before serialization.
`llm-delivery-log.ts` puts only the spans in result policy. Full text counts
against producer limits and enters result and observational hashes, not the
pre-execution template or independent locator target. Invalid marks fail before
result publication or continuation, even if execution already had effects.
There is no replay, fallback result or cleanup of unselected images.

External Analyst MCP returns full guidance without internal policy, separate
from native blocks. `canonical-conversation-outbound.ts` validates history
before dropping spans for transient public reserialization and hashing.
Operator readers retain the full public text. `work-gc-protection.ts` reads
current guidance as advisory content independently of request visibility.

`conversation-file.ts` strictly validates the selected complete consumed segment
through the single canonical reducer before any bounded suffix/cursor/public filter.
`contracts/conversation-validation.ts` checks physical declaration boundaries:
one optional Responses private row and all 1–16 calls share an envelope.
`contracts/responses-conversation.ts` checks `projection_message_ids` against
the following text or complete ordered calls and matches native function items
to original arguments, not request projections. Results follow in order across
one or more appends. Only EOF can leave a result suffix outstanding, without
liveness meaning. Projection links, row policies/hashes, rounds,
source-prefix atomic boundaries, protection and facts derive together.
Before reading the index or current segment, `appendConversationBatch` calls
`validateBatch` to check each incoming message’s schema, require one session
and reject duplicate message IDs within the batch. Only after strictly reading
the current segment, if present, does it check incoming IDs against retained
IDs. `validateConversationAppend` seeds the same turn transitions from that
read's `outstandingCalls` and used inputs. Nothing can intervene before the
next required results. It neither rereads disk nor replays the combined history.
Bounded tails may start with a result whose call lies earlier;
they never expand to recover a mate. Initial/global markers bind actual identity/
timestamp/input and preparation; unmarked/mixed histories fail without inference.

### Global ingress, disposal and reuse

Application composition creates one `AnalystRuntime` to own internal Analyst
admission. Only the first submission that passes the runtime's admission checks
resolves the model binding, allocates a direct process scope and creates the
`AnalystSession`. Until then, `executingLlmSnapshot()` returns `null` and
`awaitNaturalTurnCompletion()` resolves immediately. Neither creates a session.
This laziness does not defer the required Analyst index check or outstanding
tool-call settlement at server startup.

Internal Analyst is one serial live-turn owner: REST overlap returns busy, not a
server queue. Ordinary ingress appends marker/user together, then reads canonical
context; confirmed restart uses accepted-ID marker/confirmation without model work.
The accepted submission ID differs from every provider continuation UUID. One
pending restart-confirmation capability transfers into admitted operation ownership;
only successful schedule consumes it, while specified reusable nonscheduling
outcomes restore it. REST response finish acknowledges scheduled restart; sockets
cannot. Server composition derives immutable available/unavailable restart capability
from auth and boot port, passing it unchanged; missing required port fails.

Application cleanup closes admission and starts process termination under
`internal-analyst` even if no session was ever created. If a session exists,
cleanup also stops its direct processes and joins the session. Project Stop
does not close internal Analyst admission. Graceful cancellation
retains returned results and explicitly rejects never-entered slots.
An entered result writer completes its exact wave even if disposal reenters; it admits
no continuation/confirmation. Entered provider-error completion retains error row,
mandatory exchange evidence, terminal handoff and required notice; only later optional
UI projection suppresses. Ordinary ingress disposal preserves the committed batch
but rejects before reread/provider. Confirmed restart disposal before schedule
suppresses it; after schedule entry preserves its known response. Failures do not
authorize retry or compensation.

Pure focus/orientation/static-capacity pre-ingress rejections are reusable; strict
state/config invariants poison. Primary-local exact capacity rejection is reusable
only under its typed provenance after inner lease/progress settlement; confirmation
clears, and prior tools/results are not replayed. A nonpublication invoked-tool await
error is reusable only after successful parked-turn abandonment without disposal.
Summary/configuration/result/observer/cleanup failures retain poisoning precedence;
authoritative provider failures retain ordinary evidence/notice/reuse. No nested-
cause/message classification, drain protocol or actor recreation supplies reuse.

## Control, notifications and recovery

The Supervisor owns Start admission. Application, runtime and terminal-root refusals precede installation of a new Run. The distinct post-launch `entry_refused` requires the prepared root's natural BLOCKED settlement. The Analyst wrapper projects these typed refusals as ordinary failed tool results, so the turn can continue. Settlement exceptions propagate instead; publication uncertainty is fatal.

Supervisor alone derives runtime status, current leaf and intervention admission.
Public reads project injected process identity/observation clock, never enumerate
cards/sessions or infer runtime from files. Intervention requires initialized stopped
or settled paused; uninitialized/starting/running/pausing/closing/error rejects.
Pause gates only autonomous provider entry; admitted tools/processes/actions/backoff
continue and global agents do not use that gate. Resume opens that same Run frontier.

### Notifications and urgent joins

The current card head selects the mailbox. Enqueue acknowledges admission, not
delivery. Only the compiled designated recipient receives and removes notices.
In `agent-executor.ts`, `notificationMessage` renders each body as one ordinary
user message at entry, in ordinary and corrective continuations, on pending
refusal and on stale reviewer refresh. The JSON text quotes the original body
under a channel label, without attributing a sender or changing storage or receipts.

`AgentExecutor` selects notices for any schema-valid recipient `emit_result`
before `nodeContext.accept`, including nonterminal outcomes. After an initially
empty selection, `node-execution.ts` can return `pendingNotifications` after
awaiting native source preparation or verification. The executor then repeats
selection for the same call. The `pending_notifications` failure establishes
that notices were pending at rejection, not necessarily at submission. Each admitted re-arm for
this reason appends the paired failure, ordered notices, correction and
diagnostics in one continuation batch without claiming the result.

Entry appends notices individually before any reviewer message and removes
selected IDs before transition context. Continuations remove them in `afterAppend`.
Both require known append success; interruption before exact-ID removal can
duplicate delivery. Publication uncertainty forbids follow-up.

Nonrecipient DONE has a source-declared pending alternative to the recipient
in the same table; it performs
normal acceptance before testing presence, without exposing the queue. BLOCKED,
cancel/refusal/failure may clear undelivered context. Ordinary queries expose no
queue count/IDs/membership; generic version changes may still reveal activity.

Before any enqueue, the Supervisor selects the urgent route synchronously.
It starts with the target already read for authorization. At each step it
reads the parent and checks that `child_membership` includes the current child.
If the walk continues, that parent becomes the next child even when skipped
as a recipient. Each synthesized notice therefore names the original descendant
and the recipient's immediate child, with that child's status as observed
during selection, not at delivery.

The Supervisor enqueues the target first, then eligible ancestor notices
bottom-up through the nearest eligible running owner or, if none, up to project.
It skips terminal and BLOCKED ancestors for synthesized notices. For each
recipient, `notifyCard` reads the card afresh and checks lifecycle and activation
winner. On admission, `CardService.enqueueNotification` reads the card again
for publication.

Without an eligible owner, urgency creates no interruption, activation or Run.
After known enqueues, the Supervisor checks cancellation and runtime admission
and revalidates the captured owner, node ordinal, suffix and leases before
claiming the interruption. It installs the winners and one settlement before abort.

| Join edge | Purpose |
| --- | --- |
| Old boundary consumer → successor tracker | Installs derived interruption event/new guarded task without awaiting Supervisor. |
| New task → captured urgent settlement | No record/session/process/provider preparation before settlement and authority checks. |
| Urgent settlement → descendant + retiring boundary joins | Never joins surviving boundary lifecycle/current guarded task. |
| Halt → current/retiring owners + same urgent settlement | Urgent work never waits on its encompassing halt. |

Descendants stop leaf-to-root; boundary retains activation/parent direction. Urgent
root replacement stops root last, retires it and installs one STOPPED replacement
in the **same** Run/gate, transferring settlement through map swap. Pause-before-claim
suppresses; Pause-after-claim parks successor provider frontier. Stop/close suppresses
replacement. No old call/result is reconstructed from child status or replayed.

### Stop, application close and cancellation

Result, cancellation and interruption compete for one terminal winner.
`cancelOwnedOrStored` checks the whole active suffix before claiming any winner
or moving leases to settling. One failure boundary covers that claim, preparation
of all processors before any abort, and the awaited deepest-first settlement loop.
`settleCancellation` memoizes each owner's promise so concurrent callers can join
it. It joins the processor, returns native source when configured, freshly lists
children and cancels eligible stored descendants before publishing the owner's
status and releasing it. Authority checks fence continuation across awaits.

An ordinary failure after claim starts `beginHalt('runtime_failure')` only for
the same installed Run without an existing halt. A conflict or stored-only
failure does not trigger it. The live status publisher retains its own
`publication_failure` halt. Cancellation rethrows without awaiting halt: the
halt may itself need to join the processor making the call. It interrupts
admitted and settling child leases and rejects remaining owner settlements
before joins, so a parent cannot stay waiting for natural child delivery.

Controlled interruption closes dispatch and continuation, joins started work
and settles without rearming. Hard revocation instead fences late results:
entered publications stand, raw external work can be abandoned, and the actor
retains its own `joinLocalReads` drain even if the tracker is revoked.
An unexpected invocation rejection also drains started reads but leaves the
unpublished wave and remainder outstanding rather than writing across a gap.
Publication uncertainty goes directly to the fatal owner before any such wait,
report or cleanup.

Project Stop is one non-domain halt, not cancel or full-chain durable settlement.
It freezes owner graph, closes admissions/gate, interrupts leases and rejects owners
before awaits, aborts/disposes all then joins. This settlement-before-join breaks
LLM→child lease→activation cycles. Success clears authority to stopped; failure
retains halt/graph in error and blocks Run. Stop writes no card outcome. App close,
Stop and actor-main containment converge there; publication uncertainty bypasses it.
An ordinary synchronous root handoff failure starts this halt for the same Run
unless another halt already won. Start propagates the error without awaiting joins.
Even successful containment can leave a durably running project without a live
owner for strict recovery at startup or a later explicit Run.

During native entry settlement, a chain failure or ordinary BLOCKED publication
failure that wins the halt rejects the root with its original cause. A winning
Stop supplies the shared `RuntimeStoppedInterruption` even if BLOCKED already
committed. Start follows the owner rejection without waiting for containment.

`beginHalt` records containment failures separately. The initial `closing`
transition in `ownershipTransition` tries the status notification and then
invalidation, in that order, before synchronous owner cleanup. The first ordinary
notification error wins over later containment errors without replacing the halt
trigger or owner cause. Neither notification failure skips the remaining work:
invalidation after a status error, lease interruption, owner rejection, aborts,
joins and process termination. The halt retains the graph in `error`; joining
and later Stop calls reject with the retained failure. Publication uncertainty
is immediately fatal even after an ordinary error, with no subsequent read,
retry, result, halt, logging or cleanup.

Boot's terminal coordinator synchronously tries every admission closer before its
first await, then reverse-registration bounded cleanup leaves. Runtime cleanup awaits
the same halt, not duplicate Stop/root termination. Fixed component/code reports
record timeout/rejection without skipping later leaves. `App.stop` returns report;
process adapters own warnings/exit. Confirmed restart exits 75 after acknowledgement/
cleanup, not proof of replacement boot. Bodyless Pause/Resume/Stop reject any defined
body before runtime; Restart requires exact confirmation and authenticated capability.
See [runtime control](../runbook/runtime-control.md) for operational decisions.

### Startup and Run recovery

After strict admission but before usable stopped/readiness, composition settles the
configured Analyst and then established Oversight via `conversation-recovery.ts`.
`appendUncertainPriorToolResults` preserves the recorded prefix and appends
one permanent uncertainty-only failure per outstanding call in order in one
append, using each original position, identity and stored policy.
Absent Oversight stays absent; no notice/new ingress/provider/tool/check is started.
Init does not gain this server-only correction. Actual-use owners may do
the same only for imminent configured card activation or a newly admitted
ordinary internal Analyst submission. Split declarations, gaps and nonfinal outstanding
calls always fail. Live Oversight and confirmed restart cannot close a suffix.

Supervisor's one broader card-chain loop is shared by startup and explicit Run.
It selects all committed linked running cards and rejects branching or discontinuity.
Working leaf to root, Supervisor stabilizes each card's sessions in the workflow's
`cardSessionAgentNames` order (first occurrence, not sorted), then immediately
publishes that card as stopped before moving to its parent. Card recovery owns
classification/recovery notice, not globals. Clean/system-only/settled-terminal/
exact recovered sessions are read-only. An outstanding group must belong to the
latest interrupted activation and takes precedence over a successful prefix.
Tool-pending gets all missing uncertainty results then one notice;
provider/text-pending notice only. Notice binds latest valid activation and exact
deterministic source, not child outcome. Actions/logs grant no replay.

Startup is ownerless and stays stopped. Run uses the prepared root's authority
for recovery publications. Recovery selects STOPPED for the root, but native
entry refusal can still prevent processor dispatch. First failure ends loop; a
known partial stopped-descendant prefix is valid for a genuinely new attempt.
Ordinary Stop can leave durable running for later Run recovery. No multi-card
transaction, actor reconstruction, graph-position recovery or automatic Run exists.

Ordinary card dialogue and provider evidence require durable running card
ownership; urgent recovery joins summary/evidence before stopped publication.
One explicit parent operation can publish a successor on an inactive child.
`PlannerChildControlPort.restartChildConversation` in the Supervisor's
`boundParentControl` checks the open running parent, executing node, session
and compiled authority before target I/O. It excludes any child owner, checks
fresh membership, status, reached-card grant and `cardSessionAgentNames`,
then synchronously calls `restartConversation` under `publish(parent,…)`.
It creates no child owner or evidence writer. Thus running
chain/configured globals/app log explain interruption-suspect writers, **not** a
narrower startup read scope or host/storage-loss completeness proof. Strict existing
stopped-session reads still occur; they do not gain corrective appends. Recovery is
loss-tolerant, not exactly-once effects or semantic completeness.

### Oversight schedule and check ownership

`application/project-oversight.ts` owns one monotonic deadline or one runtime
`OversightSession`, not a persisted schedule. Each eligible Run epoch waits the full
configured interval; check completion re-arms only if still running. Long deadlines
use bounded chained timeouts, not interval/catch-up ticks. Pause/Stop/close disarms
and cancels current check; retained timestamps describe only this service epoch.
Enabled or disabled configuration still compiles its selected global policy.
There is no overlap or catch-up: a short Run, repeated pauses or a long
check (including provider waits) can leave an entire episode unobserved.

The owner keeps no duplicate nominal wall-time prediction. Status reads project the existing deadline as `remaining_wait_ms = max(0, deadline - monotonicNow())` only while a timer is armed; an armed timer without its deadline throws at that use. No armed wait yields null, including during a check. Zero does not imply callback entry. These transient HTTP samples have no scheduling or invalidation effects. The web UI labels them as last observations without browser ticking or wall-date extrapolation. Host sleep can pause the platform monotonic clock; no wall-clock deadline or catch-up is promised. Wall time remains for actual attempt settlement and service-epoch facts, not schedule prediction.

`runtime-composition.ts` creates a new `OversightSession` and `ConversationLLMActor`
for each check on the same configured global session ID. `OversightSession.#run`
renders the selected role with generated vocabulary and appends a prepared marker
and a new user request. The actor sees available history or a compacted summary,
not an automatic inspection of current work. `runToolBatch` handles only the
calls the model requests.

The shared request asks whether the approach serves the accepted priority
and next milestone even if the latest issue is being handled. The prepared
role guides comparison with earlier advice and fresh work evidence. Neither
the schedule nor settlement tests whether the model inspected that evidence
or identified a useful change. A supported no-action reply, an inability to assess current progress
and even a direct final reply based only on history can all settle as `succeeded`.
Cancellation suppresses continuation after truthful settlement of known tool
results. The session clears task/controller before membership hint,
so next executing snapshot cannot retain a completed check. Expected attempt failure
settles failed; unexpected owner/protocol failure closes App admissions, joins bounded
cleanup and exits 1. Publication uncertainty bypasses that cleanup at the fatal port.

Oversight's allowlist has no command/MCP/skill/record-write/child/lifecycle authority.
Its only intervention is the shared notification input/result port, admitted under
the exact active check signal, for a card with compiled child-capable designated
recipient. Another participant cannot borrow that signal. The
[convergence policy](prompts.md#convergence-within-existing-role-decisions) describes
profile-specific evidence and advice guidance. A supported concern can prompt
targeted advice; the recipient (Manager in Lean, otherwise Planner in bundled
workflows) decides, and a check can succeed without action.
This guidance adds no detector or scheduling guarantee. Analyst uses the same
notification contract under its own audited runtime-cancellation admission,
never an agent-name-inferred fallback.

## Project notice ownership

`GlobalStrip.vue` opens `ProjectNoticeDialog.vue`. Its runtime store action
uses the typed operator request, independently of chat or card selection.
`src/server/routes/operator-runtime-card-handlers.ts` delegates to
`RuntimeApplication.publishProjectNotice`. `SupervisorRuntimeApi.assertProjectNoticeAdmission`
checks open application admission and absence of the private GC hold just
before synchronous publication. Inventory alone does not close ingress.

`src/persistence/project-notices.ts` owns both lazy files. `layout.ts`
locates the feed at `.saivage/agents/project-notices.jsonl` and each
`notice-cursor.json` under its exact conversation session root. Selection and feed publication read
the whole feed, with cost growing with history. Only established absence
permits fresh publication; otherwise the append requires the existing file.
GC rejects torn input without truncation. Session selection validates any
cursor against the freshly flattened applicable row, not a remembered
high-water mark. No startup inventory, fan-out traversal or access through
Files or ordinary agent file reads is needed or provided.

`ConversationLLMActor.#runProvider` selects after deferred ownership checks
on each logical primary. A new batch updates `PreparedInvocationContext`
and recomposes `providerConversationProjection` even for globals without
a record supplier. The actor shares the conversation read and any reread
after record observations, preserving `recordProjections`. The resulting
`operation.input` reaches compaction and exact admission before dispatch.
The request carries the frozen block; only the current invocation holds
the newly selected final position.

Only for a newly selected batch, after `#persistProviderCompletion` returns
a valid message or tool turn, the uncancelled owner replaces its own cursor
before handing off that result.
A known prepublication error warns locally and preserves the handoff, including
declared tools. Uncertainty goes to `#deliverPublicationFatal` before warning,
handoff or cleanup. See [project notices](../spec/system-specification.md#project-notices)
for audiences, progress and repeat presentation.

## Canonical graph and direct persistence

Identity derives parent/depth, never membership. CardService exact target traversal
proves only committed root-to-target membership and reached heads/selections;
subtrees ordinarily follow committed order. Neither a narrow relationship read nor
a full active traversal adds a declared-prerequisite graph. The full active
projection used by deletion is local to that call.

The strict Analyst and Planner creation schemas reject `depends_on`, even an empty
array. Tool discovery publishes definitions from the same schemas used to validate
arguments before executor entry. Strict reader and unexpected errors are not
reclassified as schema failures, and publication uncertainty retains its fatal
boundary.

Creation starts parent-local segment a every time and exclusively mkdir-claims each
forward-derived candidate; **only** that mkdir's EEXIST advances spreadsheet sequence.
No candidate/sibling inspection or allocation from history. Exact parent read comes
first, then overdepth rejection; in-limit workflow/lifecycle/child permissions and
depth-twelve leaf check precede claim/publication. Complete child
bootstrap, configured sessions, artifact/head precede one parent snapshot/head adding
both monotonic membership and complete active order. Failed claimed namespaces stay
consumed and ignored. Tombstones retain membership/order and terminate traversal.

#### Child activation after failure

After ordinary failed-child settlement the active parent (Manager in Lean,
Planner in `classic-typed` and `classic-git`) can reopen
the same ownerless immediate child under its grant. `reopen_card` changes
FAILED (or DONE) to CHANGED without erasing history or activating the child.
Separate `activate_card` admission requires an active parent, permitted child
type, eligible entry and nonblank direction. It starts at the configured entry with a fresh task
allowance, not at the failed node's former position. Ordinary record and
result requirements still apply.

Lean Planner proposes recovery; Lean Manager and the `classic-typed` Planner
choose the next authorized action, including after child returns. Where order
is open, restoring and finishing the interrupted objective through required
checks precedes even unrelated started work. This includes clearing blockers
and arranging prerequisites. Only after recording why no useful safe authorized
step remains now, the blocker, impact, owner, next action and resumption
condition can the parent turn to other eligible work, started before new.
Dependent work waits. Return takes priority at the first authorized decision
after clearance without preempting an active owner.
The [choice among new starts](prompts.md#sequence-unfinished-work) favors
resolving structural uncertainty, unlocking dependencies or avoiding rework.
In those two profiles, [refusal guidance](prompts.md#binding-requirements-and-provider-refusals)
excludes explicitly refused or disallowed operations. An unexplained refusal
neither authorizes nor bars the assignment. The parent favors the same child
for independently permitted work; replacement needs a card-specific obstacle
that correction cannot resolve and a fresh assignment would solve, not a
refusal count. `classic-git` retains its distinct retry and recreation policy.
Lean Manager judges progress between activations from matching outputs,
checks and findings. An isolated unexplained refusal need not delay a clear
permitted remainder; the same obstacle recurring without progress calls
for a change of tactics. These role decisions add no Supervisor scheduling,
retry or lifecycle gate.

In Lean, a BLOCKED leaf can be actionable without reopening. If an approved
design prevented even the observation needed to proceed, Manager records the
conflict and returns `replan` on the **parent**. Planner revises the design;
Design Reviewer can return `revise` to Manager until the first assignment is
feasible. After fresh applicable approval, Manager can activate the same leaf
under its unchanged sound brief. A local change of tactics under sound approval
needs no such round. These are workflow decisions, not Supervisor recovery:
neither replanning nor reactivation restores missing edits, settles uncertain
effects or replays an interrupted call.

The Supervisor owns `activate_card` admission. Before target I/O or a join,
`activateChild` checks parent owner authority, immediate-child scope from the
requested ID, and invocation lease identity. The Supervisor joins an existing
owner only if it is active or settling with the same parent and exact lease.
If no owner exists, it reads the child. Exact reads follow committed membership
links and guarantee the returned child's identity, not its continued eligibility.
The Supervisor rejects initial absence, checks authority for the reached child
and requires a durably running parent before choosing a lifecycle entry.
Native handoff settles parent source writers and publishes the checkpoint under
current owner/node checks, then reads the child again, rechecks that the parent
is durably running and selects entry from the fresh lifecycle. A missing or
ineligible child at that point prevents activation and can trigger a runtime
failure halt even though the checkpoint was published. Malformed canonical
state fails strictly. No sibling read supplies an activation gate.

#### Deleting linked subtrees

`CardService.deleteSubtrees` strictly consumes the complete active linked tree
before checking the requested union for running members. It requires a non-empty
request of active non-root IDs, deduplicates them and visits only their union
from the minimal roots. Strict consumption can fail before the running check,
even for corruption outside the union. The visit orders disjoint roots and
active siblings by code-unit card ID, independently of display order. If it
finds a running card, it returns that card's ID before any publication.
Otherwise it publishes in the collected child-before-parent order, with each
tombstone before its selecting head. Effects follow known successful
publications only; publication uncertainty permits no follow-up. Each committed
prefix remains valid without descending into tombstoned or unlinked namespaces
or rewriting survivors.

### File owners and selection

| Owner | Canonical data and consuming scope |
| --- | --- |
| `card-files.ts` | Card head selects ordinary/tombstone predecessor document plus current-only mailbox UUIDs; exact current read does not traverse old history. |
| `authored-record-files.ts` | Record head selects sole draft/baseline/latest acceptance; exact accepted predecessors are consecutive documents, independent of mutable revision. |
| `conversation-file.ts` | Exact cumulative index selects self-contained ordinary, compacted or restarted segments; shared loader distinguishes growing current from immutable historical. |
| `app-log.ts` | Complete strict event/control/external-receipt union and duplicate-ID validation before query filtering. |
| `provider-exchange-log.ts` | One strict stream per canonical session across segments; validates primary/internal-summary IDs, then latest primary by time/attempt, earlier physical tie. |
| `card-execution-log.ts` | Lazy execution format 3 entry/spawn/known finish/output associations and exact declared captures/artifacts; incomplete not live/replay state, no startup scan. |
| `config-file.ts`, `auth-profile-file.ts`, `project-identity.ts` | Exact configuration/credentials/identity files under their owning contracts. |
| `runtime/lock.ts` | Exceptional process exclusion, not durable application state coordination. |

#### Why card history can skip revisions

Start at the exact head. Its fresh UUID and mutable revision identify the
current selection. A queue-only publication changes both but still points
at the same immutable ordinary card document. If ordinary revision 4 is
followed by one queue change and then an ordinary change, revision 6 links
back to 4, not to a missing document 5. Pending pointers have no history.

Record drafts likewise change head revision without creating accepted
history, but accepted documents count **acceptances**, not mutations:
accepted version 4 is followed by 5 regardless of intervening draft edits.
Historical accepted projections have null current head identity and revision.

Current reads validate the head and selected documents, not their entire
ancestry. History follows exact predecessor links. Each reached selection,
document and link is strict at use; neither read certifies unconsumed history
or future write authority.

For an exact record version or diff, `authored-record-files.ts` reads the
record head once and streams accepted documents newest first. It keeps
matching endpoints rather than collecting intervening bodies. A diff against
`current` reuses that head and the latest acceptance from the same walk.
This changes retention, not traversal cost: the reader still reads, decodes
and validates every document it reaches. `listAuthoredRecordVersions`
materializes the entire chain and reverses it for an oldest-first catalog.

#### Card payload and live changes

The strict card payload has no `priority`, `urgency` or `depends_on`, including initial project,
child, synthetic repair and tombstone `final_card` bodies. Creation arguments reject
these keys; `edit_card` retains title-only metadata editing and its existing no-op
and lifecycle admission. Provider routing priority and notification urgency are
independent; committed `active_child_order` and explicit activation are unchanged.
`child_membership` grants reachability and records link chronology;
`active_child_order` records the complete selected sequence, including tombstones.
The live hierarchy filters that sequence to live children; new links append to
both arrays. The canonical validator refuses live `reorder` publication while
strictly validating the same kind in retained format-8 history. The persisted
changed-field vocabulary excludes all three removed fields. Files historical
wrappers follow card format 8, not a separate durable family; the live
`card-current` wrapper is versionless.

Live mutation grammar owns immutable type/fields,
membership/order, exact lifecycle companions and provenance, not fictional queue replay.
`commitActivationOutcome` is sole running-to-done/failed/blocked publisher; recovery
stop and STOPPED activation retain separate exact branches.

#### Record selection before first acceptance

Record initialization is absence-only current baseline0; opening consumes it into
draft0/target1, changed nonempty mutation becomes target document, later drafts
target accepted n+1. Baseline/draft0/empty is ineligible even with accepted backing.
Root bootstrap/repair use exact runtime authors; child bootstrap actual creator.
Direct Analyst acceptance has no transient workflow draft. No head/version catalog,
free-draft recovery or seed-provenance inference exists.

#### Conversation policy and format boundaries

Conversation 17 stores producer choices, not what a model has seen.
`schemas/context-policy.ts` owns optional `show_once` spans and their
text-relative check. `agentMessageSchema` in `schemas/validators.ts` applies
it on incoming append and strict consumption, including protected messages.
Direct spans address content; result spans address only decoded top-level
`guidance` and require canonical result bytes. Existing unmarked results keep
their exact-byte commitments without a new serialization requirement.
Protected successor equality includes the complete policy. No side index,
previous-segment lookup or conversion is involved.

Compare [current family labels](./durable-format-changes.md#current-source-baseline)
with [source changes and equal-number incompatibilities](./durable-format-changes.md#find-historical-source-evidence).
Labels are not revisions, segment ordinals or proof of compatibility. Old or
mixed card history fails when consumed. [State adoption](../runbook/state-adoption.md)
requires separate authority for external offline migration or destructive reset,
never automatic conversion or a dual reader. Materialized Planner hosts need
deliberate reconciliation with title-only editing and explicit activation;
source changes do not update installed prompts.

### Publication primitives and uncertainty

Immutable documents/segments publish before selector. Fresh exact-target lstat
refuses every present object, accepts only ENOENT and never inspects it. Owner-
established initial head absence needs no extra probe. Replacement uses one fresh
random same-directory UUID temporary opened O_CREAT|O_EXCL|O_WRONLY once, write/fsync/
close, rename target, fsync parent. No retry/alternate name/temp cleanup. All creation
uses Node defaults/umask, no mode/chmod/probing.

Head/index publication first unlinks exact prev (ENOENT only), links established
current to prev, syncs parent, then fresh-replaces current. Initial absence clears
prev/syncs without link; failed link never chooses initial mode. Normal reads/writes
never read previous bytes. Prev can be absent/equal-current and share inode damage;
it is neither transaction nor guaranteed recovery. Each card/record publication
creates a fresh head UUID including queues/drafts/discard/restoration.

Growing JSONL append is one newline physical strict versioned envelope with nonempty
ordered rows. Owners using plain append-open can first-publish on missing;
the project notice owner establishes absence on its feed read instead.
For newline-terminated app logs and provider evidence, `admitGrowingFileTail`
reads backwards in 64 KiB chunks to the preceding LF or byte zero. `readFinalEnvelope`
records whether the assembled line starts at byte zero by comparing its length
without the final LF to the file size minus one. This lets the fatal UTF-8 decoder
handle signatures as a full read would, preserving a leading U+FEFF on later
lines for the JSON parser to reject. No extra reads are needed. Tail admission
validates only the final envelope. Read cost depends on that envelope plus at most one
chunk, not file age. This is not a line-size limit or a full integrity check.
Ordinary reads validate complete stream semantics. A torn tail requires full retained-prefix validation then
exact ftruncate/fsync/close, returning validated projection without reread. Complete
malformed data, empty/no-valid-prefix and immutable old segments fail unchanged.
Conversation writer already consumes current and validates incoming batch/session
IDs, not a prospective second fold. No writer retains validation authority.

`PublicationOutcomeUnknownError` is direct owner signal; injected fatal port writes
synchronously to fd 2 and exits 1 before any next read/write/retry/log/response/halt/
cleanup/lock release. Rename/parent sync, append writes/fsync/close and current-tail
ftruncate onward are potentially uncertain. Direct unlink/link/open errors retain
their owner classification. The policy-free exact-write loop advances only positive
short-write unsent suffix; no JavaScript thrown-write retry or unknown resend.
CardProcess raw callback catches uncertainty even after wrapper cancellation; read-
owned truncation preserves it through all projection/tool/HTTP catches. Primitive
failure never becomes model failure/no-smaller/Doctor issue/containment success.

### Layout, reset and repair

Card publication establishes history/mailbox/records/accepted/conversations and each
distinct configured card session root/versions/empty index. Bootstrap establishes
global container and required Analyst. Existing empty indexes require established
parents at actual publication; no preflight repairs missing directories. Children,
Oversight, app log and work/stash paths remain owner-local lazy. Successful file
reads/readiness do not certify all future parents or require every lazy root.

Reset owns exactly cards/agents/logs/work wholesale and publishes fresh project
under exact lock; source, target outputs, search-ignore, identity, credentials,
prompts/skills/instructions, diagnostics, repair-attic and locks remain outside.
Every pre-existing lock blocks; no siblings/orphans are discovered. Noncanonical
temps/unlinked namespaces remain ignored forever during normal operation.

`inspectCardSelection` and `inspectAuthoredRecordSelection` use the strict
persistence readers to distinguish an independently invalid head from a missing
or malformed selected body. For malformed bodies the reader supplies the exact
path. A mismatch between decoded documents invalidates the selection without
identifying either file as corrupt. For ordinary restoration, `inspectRepairTarget`
in `repair-target.ts` propagates that failure before looking up the previous
slot. It uses observed card and record bytes or absence for rechecking, never
read order to assign fault.

Inspection returns a decision without applying it. `cli-repair.ts` publishes the
proposal, obtains consent for the proposed effects, then invokes the decision's
recheck, ordered steps and exact-owner validation. The decision places an invalid
head move before publication and a malformed body move after successful head
replacement. Missing paths need no move.

Previous selectors are whole candidates; indexed rollback is
only immediate wholly valid predecessor, never historical tail truncation. Current
tail is reported truncation; restoring index publishes first then truncates its
now-current reported suffix. Eligible separate discard needs both unusable card
selections, strict ancestor/type/depth proof and distinct loss consent; record damage
alone is insufficient. Six exact own roots move wholesale to fresh attic without
children/inventory; fresh synthetic runtime:repair FAILED1/placeholders/empty indexes
do not invent old facts. Later healthy-ancestor Run may let the authorized parent
(Manager in Lean) reopen it.
First failure stops, no compensation; uncertainty is fatal before report/descriptor
or prompt/lock release. Full [adoption procedures](../runbook/state-adoption.md)
require stopped exclusion, successful complete preserved backup, report/consent and
separate restart. Repair is not old-format conversion. External migration is only
explicitly requested, offline and outside product/packaged utilities. No detector,
dual reader, normalization, automatic rollback/reset or binary-only downgrade exists.

## Processes, workspace and tool evidence

Server composition creates one ManagedProcessGroupRegistry, disjoint runtime-card,
Analyst and MCP roots, then ProcessRunner. Registry owns scope/category authorization
and group truth; runner owns output/presentation, not roots or raw registry access.
Spawn installs error listener before leader-PID inspection. Dynamic direct scopes
retire only after exact positive absence; unverifiable groups remain retained.
This is ordinary lifecycle correctness, not containment of trusted root agents.

Group tracked/absent/unverifiable, native leader exit/error and each stream EOF/
closed/open/not-captured/capture failure remain independent. First authority loss
marks unavailable without probing again, manufacturing exit/EOF or restoring
authority on later exit.

`ProcessRunner.wait` owns each timed observation of a running process. It races
shared terminal settlement against expiry or cancellation, clearing its timer
and removing its abort listener before returning or rejecting. The process
provider forwards the signal for both tools. External calls await the runner
directly; LLM calls retain the `invocation.waits.waitProcess` barrier. Expiry
ends only the wait. Cancelling `wait_process` leaves the job and its result
alone, even if it exits while the barrier unwinds. On foreground `run_command`
interruption the provider requests termination and joins it before returning
a confirmed partial result. Unavailable evidence never triggers automatic kill.

Terminal wait/kill/cleanup captures records before await, forms call-local results
and retires only eligible exact presentations; entered overlapping consumers keep
their captures. A single kill joins terminal settlement on a successful or empty
stop report. Tree cleanup joins the groups reported stopped; exact direct closure
also joins residual terminal presentations in that scope. None waits for failed
groups to disappear. Ordinary failures skip drains, but all three paths join
bounded stream settlement for selected `spawnCaptured` failures (5000 ms limit).
This does not prove containment. Scope cleanup retains failed and unavailable
scopes and propagates ordinary failure after selected joins.

`spawnCaptured` returns a `CapturedProcessLaunch` with `id`, `snapshot()` and
`recordTimeout()`. Both methods use the exact launch's current presentation.
`recordTimeout()` sets only its `timed_out` flag, initially false; it neither
signals the group nor changes earlier copies from `snapshot()`. Direct or tree
cleanup can retire the ID from lookup and control without losing the caller's
observation, even when the join rejects. The snapshot grants no process control.

Like the finite executor, `runGitWorkflow` records a timeout before requesting
termination only when the deadline wins. Each Git command races settlement and
interruption against the remaining invocation budget. The same immutable winner
determines the termination reason and whether the finish reports a timeout;
a timer firing during an abort join cannot change the decision.

`GET /api/processes` and `list_processes_tool` read the shared server runner's
current list. `buildProcessView` copies `timed_out` directly, independently of
status and leader exit. `ProcessWaitResult.timedOut` describes one wait only:
an expired wait on a running process neither sets the flag nor retires the row.
Recording a command deadline does not extend the row's lifetime.

Process logs append synchronously per callback, no retained WriteStream lifecycle;
uncertain output writes are fatal before retirement/evidence/cleanup.

`command-policy.ts::sanitizedCommandEnv` owns inherited allowlist including optional
four Git author/committer variables; no default identity or arbitrary credentials.
Stdio MCP applies explicit configured env afterward. Ordinary `run_command` sends
one unchanged `bash -c` argument. The tool catalog supplies the card binding;
`tools/process-provider.ts` admits cwd first, then lazily ensures ordinary `public`
and `repos` directories before spawn. The pure `cardWorkRoot`, `cardPublicWorkRoot`
and `cardReposWorkRoot` helpers in `persistence/layout.ts` derive paths, not effects.
The launch uses already-admitted ordinary components or creates missing ones with
Node defaults, without scanning contents. Failure prevents launch without undoing
known successful creations.

`SAIVAGE_CARD_WORK_ROOT` names the absolute card work root,
`SAIVAGE_CARD_PUBLIC_ROOT` its `public` child, and `SAIVAGE_CARD_REPOS_ROOT` its
`repos` child. `SAIVAGE_CARD_SHELL_ROOT` has exactly the same absolute value as
`SAIVAGE_CARD_PUBLIC_ROOT`. The launch neither consults nor creates the old
`shell` pathname. A relative link created during
[external adoption](../runbook/state-adoption.md#card-workspace-pathname-adoption)
is for legacy pathname lookups, not a second derived locator or a managed write
address. Global invocations get none of the four variables and create no card
workspace. The generic `ProcessRunner`, sanitizer and other spawn owners retain
their contracts. Compiled `shell.run` uses its own script/argv/env/time/artifact
contract in both binding forms, not the `run_command` locators.

Purpose-named `public` children hold disposable work; `repos` holds named
checkouts. Both are ordinary concrete work, governed by existing explicit GC
protections, not automatic retention or cleanup. Native absolute/system cwd
selects system destinations; relative/project cwd stays contained. Task-justified
external checks remain permitted within their own scope. Captures stay
project-owned, default cwd stays the project root, and HOME, TMPDIR and caches
are not redirected. This organization gives neither a sandbox nor exclusive write
ownership.

Process result owner reads captures once, decodes the UTF-8 prefix and selects
scalar-safe 2048-byte/30-line heads, raw counts/completeness and fallback URLs.
Strict successful run/wait/kill envelope is at most 32768 canonical bytes; generic
historical list data is not backfilled to today's ProcessView. Primary-only URL
omission happens after strict successful result validation including full guidance;
durable history keeps original bytes and summary source retains both URLs.
Missing output is not completion or containment.

Agent read/glob/grep use native absolute or project-relative paths via
`workspace/agent-read-path.ts`, distinct from contained mutations/images/operator
Files. Explicit ordinary aliases may read external targets; secrets/internal
namespaces remain excluded before content/enumeration. Discovery skips fixed
build/cache/dependency/.git directories and does not recursively follow directory
symlinks. Once a regular file is selected for raw content, read, direct grep and
existing-content edit refuse the selected config identity or the reserved
`.<target>.<lowercase-v4-UUID>.saivage-tmp` basename, including admitted aliases.
Recursive grep skips such files; metadata reads, directory dispatch and glob
name matching do not impose this raw-content decision. Images refuse a lexical
publication-shaped address before candidate I/O after lexical admission and
refuse protected or reserved resolved targets before loading. Project recursive
search loads strict `.saivage-search-ignore` once per invocation before
directory traversal; explicit files/external roots/nonproject schemes do not
load it. The loader applies ordinary native read admission to the policy's
lexical and resolved paths without a resource-root exemption, and retains the
selected-config and reserved publication basename checks. Admitted aliases may
resolve outside the project. A refused source fails the search before content
access instead of being treated as absent. This is pruning, not authority to
read otherwise protected content.
One fresh deterministic traversal computes total and requested window; no snapshot,
index or stash. Record search reads effective declared logical records, not physical
head files. Current reads are observations; immutable version tools alone emit
retained locators/hashes.

Shared collection packing measures final settled envelope, with stateless continuation
and lowercase-hex JSON byte slices for complete projected items. The global
`read_agent_session` diagnostics section instead uses whole-item packing: nonzero
item byte offsets reject, and an item that cannot fit refuses the budget rather
than producing hex. Its conversation owner strictly reads the admitted current
segment once and projects actual diagnostic rows before last-N selection. Typed
activation metadata omits prepared instruction text; bounded public UTF-8 previews
remain excerpts. Counts and source-order endpoints disclose selected-tail scope,
not lifetime coverage or a snapshot. Inherited synthesized notices never enter
diagnostics; exact `message_id` lookup can inspect either an actual row or a
labeled synthesized notice with unavailable original event metadata. Default
messages, compacted or restarted context and exact-entry details retain lossless slicing;
UI/full transcripts and strict consumed-state validation are unchanged. Scalar summary/
workflow rejects position; historical children page stored carrier without live-child
claims. These tool pages do not change process/MCP/session/diagnostic/control
operator-API pagination.

`src/tools/response-packer.ts` owns plaintext `TextSlice` packing for content,
metadata paths and diffs. The card version provider applies `canonicalJson` to
the result of `projectCardDiff` before passing the complete text to the packer.
For ordinary file reads the source is the decoded text, not the file's stat size.
`packTextSliceData` encodes the source once per call and uses that UTF-8 buffer
for the total, boundary checks and slice intervals. It clamps starts past EOF
to EOF, rejects starts inside a character and rounds only candidate ends down.

The packer checks the empty envelope first, then searches up to the smaller of
the remaining byte count and `response_bytes`. Each probe measures the complete
settled success envelope, including JSON escaping and the widths of numeric
fields. A fitting empty slice suffices only at EOF; before EOF a zero-byte
winner is a budget failure.

Bounded webfetch owns one reader; metadata GET
discards bodies by awaited cancellation. Successful
no-save text can return a scalar-safe head/count/pointer under the settled envelope
budget and stash the full normalized retained text when it does not fit inline.
Binary/non-2xx/save paths fail max bytes.
Webfetch itself performs no stash discovery/GC/retry. Explicit work GC inventories
the global stash but never selects it, independently of any `content_url`.
Write/edit admission distinguishes lexical tmp capability
from normalized destination identity; a plain/system alias to protected .saivage
does not acquire tmp authority. URLs redact userinfo/query/fragment before output.

## Provider context and compaction

Contracts own pure provider/context/request/failure/validation declarations; runtime
owns source selection and context; agents own actual request/admission/attempts;
persistence owns successor publication. The runtime projector shares one row selection
policy between two entry points. Each writes only to its own destination:
`composeContextProjection` returns a `ProviderConversationProjection` directly;
`appendRefineSources` appends source components from newly covered rows to the
refine accumulator's current increment.

For ordinary direct refine source, `directRefineKind` in
`context/composition-projector.ts` selects the label from `instruction_origin`
and row kind, independently of `directMarks`. `refine-accumulator.ts` carries
the component's kind into `source_kind` on whole and split ranges and on
empty repeat references. Comparison uses the marked part's scope and text,
not the label: `workflow:repair` and `workflow:text` can share wording in
`workflow:user`, while record prompts retain their record-specific scope.
Prepared and protected orientation and `released_protected_instruction` keep
their separate labels.

`prompt-api.ts` renders full text with optional spans. The card and global
callers keep complete role text for the prefix and activation evidence but
project the static role within itself before compaction preparation. Node
spans move past the heading without covering the native suffix. Prepared
blocks retain full snapshot hashes; fired workflow and record prompts carry
their own declarations into durable content policy.

After latest-snapshot verification and row selection, `ShowOnceWalk` in
`context/show-once.ts` compares complete marked strings in emission order.
The primary walk separates prepared roles, configured user instructions,
other runtime roles and each tool name. It spans protected history and the
uncovered suffix, never a private group. Bookkeeping uses intact rows even
when projection drops an empty standalone copy. The actual emitted dynamic
count locates supplements; only emitted non-dynamic context needs a boundary. A result
keeps its pair and merges guidance removal with any process URL projection
before transient hashing. Each changed coverage gets a fresh walk before
estimation, fingerprinting and exact adapter admission, not a remembered
decision from a previous candidate.

Each `selectRows` walk in `context/composition-projector.ts` pairs calls and
results by `session_id`, `source_input_id` and `tool_call_id`, not by adjacency. If a call
needs decoding before settlement, the pending entry keeps the original row
and reuses the embedded `id`, `name` and original `arguments` string. Otherwise
the projector decodes the call at settlement. Settlement replaces the map
value with `null`, retaining the key to detect duplicates. No projection
shares this map with another.

Pairing alone does not prove a record write. For primary record projection,
`context/record-projection.ts` requires the exact pending call row, a successful
executed write and a matching draft mutation. A later write displaces earlier
proof even if skipped or failed; a private row or any marked projection clears
both pending and proven writes.

`settleToolBundle` in `context/row-policy.ts` checks the row and policy kinds,
tool name and template hash before decoding the result once. It returns the
settled audience and evidence alongside raw metadata. For `evidence_only`,
`emitSettlement` emits one evidence component keyed by the call row ID for
refine, or passes the original result through for primary when the tool is
not a process tool and the result has no `show_once` spans. All other paths
validate the metadata with `ToolResultSchema` before presentation. These
shortcuts do not change canonical conversation validation.

For other refine exchanges, `emitSettlement` attaches `contentBlocks` only when a successful
result's top-level `content` includes an image. Without an image it emits assistant
`tool_arguments:<tool>` with the projected arguments, then user `tool_result:<tool>`
with exact `row.content` for unmarked results, including ordered text-only blocks. In `refine-accumulator.ts`,
`packNextActualRanges` can split either string across folds; `rangeItem` labels
each range for serialization. Primary keeps all calls then ordered results;
refine handles each settled member once in request order. Both snap modes,
refine increments, omission and successor checks use `safeSourcePrefixEnds`
for whole-turn coverage. No interior cutoff is safe, even after successful
results. A private row and text also stay together. The complete outstanding
turn remains visible in history, not repaired or sent by composition.

For marked source the accumulator partitions the direct text or decoded
guidance into numbered plain and marked parts. Result metadata excludes that
guidance; its parts follow separately and stay atomic with an image bundle.
Each trial prefix and correction builds a new walk. Prepared and protected
orientation remain unsplittable and separate from historical source, including
released instructions. Only a complete marked part in the actual request
can supply a `repeat_of_order` reference. A rejected reference flushes the
fitting prefix instead of splitting the duplicate. A first occurrence may
split; its ranges do not suppress a later complete occurrence. Labels and
any added interpretation count in the actual serializer probe.

Primary composition orders stable blocks, the optional project notice block,
fresh record blocks, any current accepted-record supplements, the conditional
covered receipt, one provenance boundary when non-dynamic context exists,
the latest restart warning if applicable,
accumulated history, newest recovery/refusal facts, retained instructions and uncovered
suffix. Record-observation bookkeeping remains internal to preparation and strict
successor validation, with separate operator audit and explicit session-inspection
access; it is not synthesized into primary or summarizer requests. Ordinary refreshed
reads do not change preceding retained history. Actual tool/prompt content, including
requested inspection data, retains its normal projection. Structural preparation
snapshots never reenter context.

`llm-actor.ts` selects a direct primary refusal only for an open autonomous
continuation with `restart_child_conversation` in its compiled tools (shipped
Lean Manager). The validated final read pairs the parked turn's input and
slot with the executed `activate_card` result, including before later skipped
waves. It checks the immediate child, session and marker locator. Only the
result row ID, card ID and safe typed result travel to that next live input.
An uncovered result uses ordinary tool projection alone. Otherwise
`composeContextProjection` quotes the return as user data keyed by row ID,
not an unmatched tool result. This substitute is not refine input, a new
history row, a GC root or interruption recovery. Completion drops it before
any further continuation.

Card history is independent of that quote. If a missing reference would
change the decision, Lean Manager can use `list_card_versions` and
`diff_card_versions` on the same child to compare an earlier distinct state
(such as running) with the relevant blocked version. The changed `lifecycle`
can expose the safe typed result omitted from `get_card` and `get_card_version`
summaries. The comparison uses exact numeric catalog versions, not head
revisions or assumed neighbors. Both artifact `entry_id` values must match
the catalog across slices of `diff.content` (`diff.next_offset_bytes` supplies
the next `byte_offset`). A matching full session identifies historical evidence,
not a new return or present permission. Unchanged fields, incomplete slices
or unavailable history don't prove absence.

`bootstrapContextSupplier` passes the prior and current observations to
`renderRecordPrompt` in `src/runtime/records/record-prompt-content.ts`.
The shared `recordSelection` line summarizes the transition, locator and
data exposure. The conversation keeps the exact current observation and
prompt provenance separately; consumers do not reconstruct facts from prose.

`bootstrapContextSupplier` prepares `recordProjections` separately from
`recordBlocks` for compactable effective inputs with a nonbootstrap `continue`
requirement and the selected `recordDataOrWrite` field. Each new logical operation
replaces both collections together. The compiled host and any currently effective
accepted snapshot come from the same preparation even when no prompt fires.
Compaction and pinned retries reuse these inputs, not an earlier visibility
decision. They are not additional refine blocks.

`primaryRecordProjection` in `context/record-projection.ts` tracks one nearest
write across all keys while walking the uncovered suffix. A later write displaces
it. `provider_private` and every `provider_projection` clear pending and
proven evidence on every route. Only a matching successful executed write
can establish the draft mutation. It must still be the prior current observation
for the key when the changed acceptance appears. With exact argument, identity,
version, digest and whole-render agreement (including the compact selection
line), the projector can emit a smaller
request-only prompt copy referring to that write. Refine and protected text
retain ordinary content.

For a marked fragment, `record-projection.ts` also checks the ordinary spans
against the stored ones and compares the marked strings in order before using
the alternate render's own offsets. Mismatch leaves the row intact. Unmarked
history stays unmarked even under a newly marked host. Whole marked records
skip substitution and compare within the exact `record_prompt` and observed
selection scope; prose alone cannot stand for an acceptance.

Compacted observations seed prior descriptors for rendering, never write evidence
or visibility. Visibility requires the matching host reference, reason, typed
selection, exposure and entire ordinary rerender. A matching head UUID and
revision need no supplement. If only the head differs, the refresh supplies
the frozen current descriptor and points to effective accepted data by entry
UUID and versioned locator, not a printed head ID. The citation survives a
proven write substitution and also identifies preview data. Without a match
the projector inserts the frozen descriptor and ordinary value (including any
preview) before the history boundary. Prospective and published projections make this decision independently
for their suffixes. Trigger estimates, candidate fingerprints and reduction,
then adapter measurement and hashing account for the actual projection.
Restoring data can defeat reduction or admission; atomic grouping and tail
selection still use the intact record source.

Primary composition checks the selected uncovered `model_recovered` text or the
inherited `latestRecovery` identity. Refine selection checks only newly covered
rows and renders the same historical system warning with the same source ID
for a selected recovery. `RECOVERY_PRESENTATION` describes possible effects,
not the current result or new authority. It points to applicable evidence,
including permitted inspection of the affected project target, not replay.
That permission does not extend to uncertain Saivage-owned durable publication, which
is fatal before any follow-up in the affected owner/process.
Only the projected copy changes:
the slot retains the source and activation IDs, and `currentCoveredRequiredFactRows`
reconstructs the canonical notice for session inspection. `estimateMessageTokens`
uses the projected warning via `projectedCanonicalRowContent`. Refine range offsets
and lengths likewise measure projected UTF-8 bytes, not stored notice bytes.
This can change what fits near a budget limit without changing request admission rules.

Only the refine accumulator supplies inherited history to a fold: the selected
genesis summary initially, if present, then the previous successful replacement.
An unchanged inherited recovery or refusal slot is not new source. When a new
notice supersedes an inherited slot, the accumulator adds the old meaning once
as historical source before the new notice. For recovery this is a distinct
`superseded_recovery_notice` naming the old activation input ID. It leaves room
for later evidence to establish completion; it is not another current warning.

Summary source is validated then projected one-way; transformed range text is not a
durable row. [Prompt handling](./prompts.md#composition-compaction-and-evidence)
explains retention and prepared/current/historical distinction.

### Self-contained successor and sequential construction

`llm-actor.ts` selects the reason to compact. Follow the
[successor decision table](../spec/system-specification.md#which-successor-qualifies)
before interpreting a size change: a lower token estimate alone cannot clear
a local accounting-byte rejection. Under `runtime/actors/compaction/`, the
owners separate choosing a cut, constructing a proposal and publishing it.

1. `round-classifier.ts` identifies conversation rounds. `compactor.ts`
   works backward from the tail to select at most two positive safe prefix
   ends: preferred, then furthest legal if different. Whole fitting rounds
   use the configured straddler rule; an oversized newest round permits a
   row-level suffix target snapped backward to an atomic boundary. The
   target guarantees neither a particular retained tail nor a fit.
2. `refine-accumulator.ts` advances over disjoint increments of that prefix.
   Each ordinary fold updates the summary, not the file. A structural-only
   advance needs neither a provider nor an invented prior summary. Local
   state commits only after the whole advance. Geometric probes and bisection
   of whole components precede code-point refinement of the next text
   component; images stay atomic.
3. `summarizer.ts` admits the actual serialized request, including wrappers,
   escaping, prepared blocks, accumulated summary and 2,000 requested output
   tokens, and owns invocation and exchange evidence. The 12,000 and 6,000
   UTF-8 byte aims for normal and corrective output don't reject complete
   long prose. Cancellation checks cannot interrupt synchronous serialization
   mid-step. There is no universal linear-cost or fit guarantee.
4. `compactor.ts` compares complete prospectively valid projections under
   the selected strategy. It reuses one preallocated successor identity.
   `no_smaller_projection` publishes nothing. For a winner,
   `persistence/conversation-file.ts` (`publishCompactedConversationSegment`)
   freshly checks the source prefix, atomic tool/private bundles, protections,
   facts and physical suffix, publishes the segment and only then selects it
   in the cumulative index. Unknown publication permits no follow-up.

The compacted genesis supplies the next operation's inherited history:
`summaryText`, ordered `protectedPrompts`, newest recovery/refusal slots,
descriptor-only `latestRecordObservations`, exact source/cutoff and
between-rounds or inherited-open continuation. Current projection never
opens old bodies. Required facts grow with actual keys, without fixed-memory
eviction. No checksum lineage or retained-row inventory certifies prose edits.
Freshness and cursors compare UUID **and** ordinal, including after rollback
and recompaction.

Both endpoints share one correction within 16 logical calls. The accumulator
retains the latest genuine fold recipe and a correction bit, not a pool,
cache or candidate table. Three paths supply the correction reason:

- `summarizer.ts` distinguishes empty text, tool calls and Chat `length` (incomplete
  output). `refine-accumulator.ts` also recognizes a direct provider-attempt
  `LlmRequestError` of kind `output_token_limit_exceeded`, not provider input exhaustion.
- If the packer cannot fit the next minimum range alongside a completed summary,
  the accumulator can regenerate that prior fold for `request_context_capacity`
  and resume packing at the same cursor.
- If no completed candidate qualifies and construction otherwise succeeded,
  `compactor.ts` checks the latest projection. Preventive excess over the hard
  ceiling (`residual_capacity`) takes precedence over failure to shrink by the
  strategy's measure (`no_reduction`).

The accumulator selects a fixed opening within the ordinary opening's JSON-escaped
UTF-8 byte budget. It reuses the pre-fold history, orientation and exact ranges
without repacking, then serializes the fresh request and checks exact admission
again. Rejection consumes the correction without a send. Protocol, infrastructure,
invariant, cancellation and evidence failures do not become size rejections.
A qualifying completed candidate precedes eligible declared omission.

`sendAdmittedSummaryRequest` binds publication to the compaction owner, canonical
source session, derived internal session and fresh summary input. Each logical
call starts at index zero. It publishes intermediate errors before continuing
and the remaining settlement, if any, before cancellation or refusal conversion
and completion validation. Summary rows have no conversation links and emit
no primary hint. A filtered successful completion stays recorded as success.
The first real summary policy refusal leaves its source-session evidence intact,
then forbids more summary calls for that invocation. Without ordinary candidate,
eligible local declared omission may discard inherited compactable prose/covered
narrative at the same strict endpoints, retaining protections/facts/context/
continuation/suffix. Partial folds supply no coverage; no extra image/history/provider
read is used. Concrete days of narrative may be lost. If no candidate succeeds, card
compaction-summary-blocked/global safe failure retains original primary evidence
and summary ownership. `SummaryEvidencePublicationError` cannot authorize fallback;
unknown publication remains fatal. Last-chance summary-unavailable marker carries
no route/attempts and prevents duplicate/reidentified primary/summary evidence.

The omission successor stores `LOCAL_OMISSION_SUMMARY` as `summaryText`, not
as a protected instruction or required fact. On the next ordinary content fold,
the accumulator supplies that text as `inherited_history` alongside new source
ranges, without replaying covered rows. The fold replaces the prose in full.
Even a valid replacement can drop the notice; the cutoff records coverage,
not which conclusions or warnings survived.

Restart instead derives protection and the latest recovery and refusal
facts over the entire validated current input. It refuses unanswered calls.
`conversation-file.ts` publishes a fresh genesis-only segment, then replaces
the cumulative index through its previous slot. Only selection makes the
successor current. No tail, open round, summary or record observations cross.
Refine therefore starts without prior prose and record preparation can feed
unchanged selections again. The parsed catalog through the selected entry
supplies `latestRestartVersion` even after further compaction; the projector
uses it for one stable system warning without reading predecessor bodies.

### Request plans and exact admission

The same logical input retains its direct refusal selection through refresh,
preventive compaction, local admission, authoritative recovery and pinned
retry. Fresh, prospective (including omission) and published projections
all condition the quote on actual coverage. It counts before fingerprinting,
reduction tests, hard limits and serialization. A candidate that cannot fit
doesn't qualify by dropping it. No delivery or later recall is guaranteed.

Actor weights and provider wire admission are separate. Candidate builder maps
ordered projection once, serializes canonical body, hashes and estimates
ceil(UTF8bytes/4) plus each emitted image raster reservation. Each CandidateRequestPlan
retains structured candidate, capability snapshot, adapter and exact bytes; admission,
retries and send reuse them. Actor-visible weight drives preventive maintenance,
not provider fit/billing. Usable input is floor(U*C)-O; runtime binding stores max
positive capacity, actual candidate admission uses its own. Prepared input supplies
completion/utilization once, not modelParams fallback; summary uses same retained
winning admission/hash through application boundary.

Card, Analyst and Oversight invocations carry `reasoningEffort` alongside
temperature, not in candidate identity, affinity or availability. Prepared
compaction still owns the requested output. `buildCandidateRequest` refuses
unsupported transports for an explicit override. The Responses adapter chooses
the route's `{effort}` or, on omission, the candidate's `responsesReasoning`
before serialization. Measurement, SHA-256 and dispatch therefore use the same
body. Internal summaries use their own candidate defaults, never the agent's
override, even for the same provider, account and model.

InvocationService admits capability-compatible candidate membership once per
projection in route order, without credentials/exchanges/availability changes.
Incapable candidates neither trigger nor suppress size-fixable compaction.
ConversationLLMActor may do one local-exact compaction/readmission before primary
I/O. Authoritative input-context failure suspends typed admitted execution; one
compaction can rebuild only context-failed/nonexhausted retained members, retrying
the failed member first. It never enumerates routes to reopen rejected/exhausted
ones. Same input, captured blocks, tools, temperature, optional effort and attempt continuity remain;
only history changes, without reappending ingress/results. Later logical operation
refreshes records. Second rejection/failed one local pass is final, no third pass.

Attempt runner orders cancellation, unconditional body-hash integrity, retained
capability invariant, credentials, protocol wire derivation, recorder/fetch.
Integrity error escapes before classification/retry/availability/evidence. Ordered
tool schemas project frozen Chat nested or Responses/Codex flat layouts. Nonempty
surface uses auto tool choice. `allowsParallelToolCalls` enables parallel calls
for any ordinary offer, false for exclusive-only surfaces. No tools means no
tool fields. Exclusive support remains required, not a forced terminal phase. Chat/public
Responses use JSON; Codex SSE. Chat sends max_tokens, Responses max_output_tokens,
Codex neither, while admission authority remains exact. Adapters cannot read history
or choose context. Chat groups each input's calls into one assistant array
before ordered tool messages. Codex and non-private Responses map each call
and output once. For private Responses, the mapper emits native output at
the first marked projection and skips all other marked copies. It compares required producer-account
hash(provider,account); mismatch omits whole encrypted reasoning objects without
changing native text, function identities or marked pairing. Independently of
producer account, `agents/llm-openai-responses-mapper.ts` replays the exact native
`resolve_workspace_url` arguments only when the entire encoding is a one-member
JSON object whose decoded key is `url` and whose value is a string with admitted
filesystem syntax. Valid JSON whitespace and escapes remain exact; duplicate
keys, including escape-equivalent keys hidden by parsing, other shapes and
rejected URLs get the fixed `{"url":"[OMITTED_WORKSPACE_URL]"}` argument encoding.
Only that item's arguments change. Other fields, coexisting text, ordering and
the matching result are preserved. Completion-time active-credential refusal
is a separate gate; the replay projection does not alter canonical evidence.
Alias equality is not credential equality; invalid encrypted content is
terminal, never inferred provenance/backfill.

Codex affinity derives transient SHA256(project root, actual invocation owner),
including distinct summary owner. Body prompt_cache_key enters hash/admission and
header session-id derives from that body. It is not encryption/auth/global identity
or a cache-hit/economics guarantee. Protocol parsers preserve real call identities,
latest complete output and strict terminal signal. Codex valid response.completed
returns known result without waiting EOF, no delta-text assembler/fallback terminator.
`agents/llm-codex-parser.ts` distinguishes an ordinary rejected body read
(`body_read_error`) from delivered-data processing and premature EOF (`parse_error`),
without yielding partial output. Provider-declared terminal failures retain their
separate classification. The parser owns the safe failure message and reports body
disposition at consumption; it does not own the HTTP lifecycle.

### Failure, retries and evidence

`src/agents/llm-failure-classifiers.ts` distinguishes non-OK model HTTP responses
from opened terminal payloads. The non-OK model attempt reads the body once;
the Chat Completions, public Responses and Codex adapters pass it to
`classifyHttpFailure`. Classification uses the original body, not the outward
diagnostic. The HTTP lifecycle retains actual status even when a raw timer
exception supplies no exchange status.

For an actual non-OK model HTTP 401, `classifyDirectProviderFailure` selects
`server_overloaded` only when `classifyHttpFailure` observes no `WWW-Authenticate`
header and the parsed direct `error` object matches one of the two exact
wrapped-overload shapes: the sole `message` key or the four-key
`authentication_error` shape with `code` and `param` both explicitly `null` and
its own exact decoded `message`. Only the direct object's own keys count,
regardless of order; outer response fields do not affect matching. Header
presence, even with an empty value, excludes both shapes. Retry/reset timing
neither creates nor vetoes a match; other model HTTP 401s remain `auth_permanent`
before timing is considered.
The exchange still records 401 and uses the same diagnostic protections.
Opened terminals, OAuth refresh and operator/control authentication do not use
this exception. A match does not prove upstream overload.

Existing precedence still governs exact overload aliases, including the
overload-alias/auth conflict decision before the wrapped-overload check.
The classifier refines `server_transient` to identify `temporary_service`
only on compatible direct evidence: model 502/503/504, an unambiguous corresponding
Codex terminal status, or an exact service-unavailability marker on a model 5xx
or eligible opened failure. Residual 408 and unrefined 5xx stay finite; timing
alone still outranks residual 408. `mapModelRejection` checks native data codes
at model fetch and successful Chat/public Responses read rejection, not in an
outer catch. Neither the broad HTTP `network` observation nor diagnostic text
establishes `transient_network`. Codex read rejection needs no native code.

`InvocationService` passes the local streak count to `InvocationRecoveryPolicy`
only for a settled model attempt with its own error evidence. `server_overloaded`,
`temporary_service`, `transient_network`, `body_read_error` and `inactivity`
share one abortable schedule per admitted candidate: 30, 60, 120, 240, then
300 seconds repeatedly. A change among these causes preserves the streak;
another failure class ends it without refunding finite failures. The four-failure
budget and original two-hour availability deadline govern finite recovery only.
`MemoryCandidateAvailability` shares cause-specific cooling without shortening
longer failed horizons. Other invocations inherit no streak; established local
outages use their own due times.

Context suspension preserves streak starts, counts, causes and due times
alongside the original deadline, membership and next settlement index;
`pendingOutageCount` counts those outage records. After the mandatory compacted
retry, available untried or ready finite alternatives precede ready outages,
which run oldest due first. The scheduler selects the earliest applicable check
and its owner together, breaking ties in route order. Finite expiry cannot
exhaust an outage or revive an exhausted candidate. Summary calls use the same
loop with one fixed candidate; retries are not new folds or corrections.
The actor checks the one `context_failed` record against the handoff and
publishes that error unlinked before authoritative compaction. The frozen
suspension carries that failure, not a batch to republish. Preparation must
return the same next index. Failed compaction or mandatory re-admission adds
no primary attempt; a resumed refusal is terminal, not a new pin authorization.

For an eligible autonomous refusal the actor publishes the error unlinked
before the retry notice, conversation reread and single-candidate preflight.
The pinned autonomous content-policy pass retries only that refusing
candidate/byte-identical plan after overload; it cannot failover/compact/suspend or
gain a third policy pass. Continuation returns to original ordinary route with fresh
input, never replays completed tool/effect/result. A new refusal from the same
pinned candidate appends the marker first, links only that refusal to it and
delivers safe BLOCKED through normal owners.

`InvocationService` indexes each recorder settlement once from zero per input.
An abort across `beginExchange` can settle an error before HTTP dispatch.
Setup and sleep do not advance the index. Resume continues the primary count;
the pin starts at the next primary index but counts only its own settlements.
The iterative scheduler retains admitted plans, per-candidate state, counters,
latest necessary failures and the current settlement, not a growing attempt list.

A retryable error stays pending through the next synchronous route decision.
Immediate exhaustion returns it for terminal publication. Selecting a wait or
alternative invokes `PublishIntermediateFailure` synchronously, then rechecks
cancellation, time and eligibility before wait observation or dispatch.
`provider_exchanges` returns only the unpublished current attempt or an empty
array. The exact actor operation checks input, status and index with
`provider-settlement.ts` and advances its expected index after publication.
Intermediate publication neither claims terminal persistence nor adds retry
progress to the conversation. Terminal persistence claims the operation,
publishes the conversation and finishes writer observers, then publishes any
current exchange before handoff. Without a new settlement there is no exchange
append or exchange hint.

Owner cancellation is exact reason
identity; unrelated racing error retains actual failure. Known success survives
abort as facts but cannot update availability after abort. Lease revocation fences
late raw work from canonical publication/hints/delivery; wrapper rejection alone
does not prove raw work stopped. Summary evidence publishes under canonical source
session with internal-summary identity, not triggering primary input. Intermediate
errors keep `terminal_conversation_output_id: null`; terminal primary errors link
the actual issue or marker. Primary successes use `assistant_output_ids`. Provider-
reported five-counter usage preserves zero versus unknown, never sums subsets or
estimates billing. Latest-primary reader validates summary rows but excludes them
from latest competition.
Recorder failures grant no resend. `ProviderTurnFailure.exhausted` lets the
actor report the scheduler's finite exhaustion message without discarding the
original failure. Outage refinements and retry records are in memory only;
neither exchange nor private diagnostic formats change. Evidence can grow
indefinitely on disk; startup, init and each latest read still consume the full
selected stream. Interruption can leave incomplete evidence. Publication
failure stops continuation without a provider retry; uncertainty reaches the fatal
boundary before progress cleanup or any other follow-up.

Request consumption owns 120000 ms inactivity and 900000 ms absolute timers before fetch;
headers do not renew, actual body bytes/SSE data outputs do. Comments/partial frames
are not progress. Timers end before recorder/publication/recovery waits; owner reason
wins abort-associated normalization. `llm-request-inactivity.ts` observes the
actual timeout; `llm-provider-attempt.ts` keeps that timer for exchange and
private evidence but selects recovery separately. Only the exact request-owned
inactivity error before headers or on an OK response grants `inactivity`.
After non-OK headers either timer invokes the adapter with the response and
an empty body, never partial bytes. Rate, auth and protocol decisions stand;
for transient responses inactivity uses the header-only classification while
absolute expiry stays finite `timeout`. OAuth refresh has an independent scope.
It handles non-OK responses at headers without reading the body: HTTP 408 and 5xx
are finite `server_transient` with the actual status, while HTTP 429 uses the
rate-limit policy and Retry-After timing. Network failure or inactivity is also
finite transient. Other 4xx and malformed successful payloads can retain the
previous token for subsequent real auth handling. Thrown refresh failures occur
before provider dispatch; they neither send a stale-token provider call nor
create a fabricated exchange or replace credentials. Retry and failover belong
to Invocation Service, not refresh.
Latest-file replacement is accepted last-completed-write-wins with credential-loss
risk, no CAS/merge/lock. Process-local availability resets on restart and is not
durable health. Provider API projects Registry capabilities/candidate records.
It exposes no endpoints and uses no configuration fallback.
It does not present an account aggregate as model facts.

### Operational observations and private diagnostics

`observability/outbound-http.ts` supplies call-local UUID/elapsed/safe source to
explicit provider/auth/MCP/web fetch owners and scheduler waits. Composition binds
one Fastify info sink; downstream packages do not import Fastify. Dispatch/headers/
terminal/body disposition follow actual consumption, without tee/drain. Manual
retries/redirects get new IDs; native automatic redirects remain one fetch. Wait
candidate is not next-send promise. Only sink's ordinary exception is tolerated,
never publication uncertainty. This is deployment-retained stdout/journal, not app
log, public Debug or lossless durable request ledger. CLI/browser/stdio peers and
dependency tooling are not covered external fetch owners.

For provider fetches, `agents/llm-request-inactivity.ts` owns abort association
and the terminal observation. For an opened Codex response it maps the typed
`body_read_error` to the same-named HTTP `error_code`, and `parse_error` to
`protocol`, retaining actual status and body disposition without native error
text or code. A native `AbortError` not claimed by the request scope remains
`failed`/`protocol` in this observation; attempt classification separately treats
it as terminal `cancelled`/`abort`.

Opt-in `FailedProviderRequestDiagnostics` observes actual serialized failed requests
after canonical admission/exclusion. Exclusive activation UUID and self-ignore
precede finite 16 slots/one hour, 8 MiB documents or 16 KiB metadata; reuse disables
without inspecting retained data. The owner validates new private diagnostic
publications against the strict `format_version:7` and
`privacy_policy:failed-provider-request-privacy-5` pair. The owner projects a
separate diagnostic copy. Retained structural strings such as call IDs and
protocol tags are unchanged unless they contain the attempt's exact nonempty
active credential. The projection replaces those occurrences or blanks the
value if the literal remains, counting each changed slot once. It uses the
original values for dispatch and omission, and does not change submitted bytes,
actual IDs, canonical evidence or replay. The projection still counts one
omission per recognized native image block, without inspecting descendants.
Outside explicit protocol and tool-private slots, it recursively projects
ordinary member values regardless of key, including within decoded owned argument
and result objects. Exact active-credential protection and explicit base64 data-URL
substitution remain separate from image-block omission. Fidelity distinguishes
`exact`, `reencoded`, `redacted` and `omitted`; counts and hashes describe the
capture, not image discovery or a general secret-free claim.
It is sensitive private text, no replay fixture/provider receipt/canonical evidence
or UI export. Publication uncertainty is fatal before notices/retry/cleanup. Files
excludes lexical/resolved namespace; diagnostics stay outside reset and have no
reader/index/scanner/cleanup. [Diagnosis](../runbook/diagnosis.md) owns safe use.

## Outbound MCP connections and native content

This is Saivage→configured server, not external client→Analyst. Composition creates
one required immutable invocation port and sole installer, reconciles McpManager
then installs once before inbound work. Duplicate/preinstall use is invariant failure,
not unavailable fallback. Manager retains definitions/runtimes/status/cleanup;
tools receive narrow installed invocation/control ports and independent grants.

YAML entries require initial per-entry format 1 plus policy; lazy strict format 2
`mcp-servers.json` definitions contain `{connection,policy}` records sharing
connection schemas. Dynamic literal definitions cannot shadow YAML, never autostart
and survive reset. Register/replace/unregister are exact synchronous publication,
not partial config patch or topology journal. Replacement needs contained/eligible
owner, publishes whole connection then retires it; stopped status alone is not
containment proof. Unregister can commit removal before stop failure and retains
closed owner without compensation. Restart captures retained owner, joins stop,
checks identity/admission/cancellation and fresh-starts selected definition. HTTP
reconnect is local, never remote-service restart. Failed containment blocks replacement.

Binding constructs trusted card/global principals with the final selected MCP
operations (external Analyst retains its explicitly selected subset); installed delegation
preserves that context. Authenticated operator composition supplies operator
authority. Manager admission uses exact canonical root-to-card membership reads,
not tree scans, caches or syntactic ancestry alone. Invocation requires live-anchor
exposure; management requires controller/ancestor authority, independent of audience.
Reached live ancestors can contain/reanchor an unreachable anchor, without reading
below a tombstone. Global/operator admitted operations have project reach but cannot
invoke an unreachable anchor. Ancestor-only observations omit catalog/statistics.

Each synchronous manager decision consumes a fresh, decision-local definition selection:
the operator YAML source (the named entry for an exact lookup, the mapping for a
collection), the complete strict format-2 dynamic file, and retained runtime metadata.
A decision-local lazy map supplies canonical live paths keyed by exact card ID through
the injected reader; each distinct ID is read at most once within that synchronous call,
and only when a predicate needs it. Relationship predicates for exposure, management,
destination and live anchor are pure over those supplied paths. The selection and path
map are not a cache, epoch, registry or remembered authorization; they are discarded when
the call returns. Queued stdio dispatch, pre-dispatch HTTP checks and post-await callbacks
each create their own fresh decision, and an earlier selection is never reused as later
dispatch or write authority.

Runtime owner-local metadata retains last established policy/source after definition
removal, for safe observation/stop only. Dynamic scope publication updates it
synchronously without reconciliation. Connection revision hashing excludes policy;
scope edits preserve process/binding/catalog/queues/statistics. Fresh callbacks check
selected policy and exact runtime owner inside stdio serialization, before HTTP
dispatch, after lifecycle joins and before each refresh page/catalog publication.
No policy epoch, registry, second queue or lifetime hook exists. Parent adoption
uses one set-scope action only after terminal child settlement releases its parent.

Closure projects `stopping`, nonready and containment `pending`; only shared
ProcessRunner direct-scope containment plus operation settlement establishes
`contained`. Failure remains `error/failed`, retaining ownership and blocking names.
Leader exit/EOF/missing process ID is not group containment. Safe failure categories
are startup_failed, transport_closed, process_unavailable and containment_failed.
Boundaries are local_process_group or local_connection; HTTP never contains remote
processes. Foreground stdio workers in the same group are covered; escaped workers
need external supervision. Stderr is drained/discarded, not archived.

Each runtime owns transient binding UUID/catalog UUID and a complete discovery snapshot.
Ready requires initialize/initialized/all list pages under one 180 s budget. HTTP has
no HEAD prerequisite or roots advertisement; stdio uses project cwd and answers
negotiated roots/list on one permanent bounded receiver. Method requests dispatch
before response correlation; pending slot registers before write. Catalog refresh
uses same connection,30s queue-inclusive budget and fresh UUID even identical tools;
only complete current candidate publishes. Whole schema remains intact/fingerprinted.
Ajv2020 handles absent/2020-12 declaration, draft07 only explicit draft07 (each empty-
fragment variant allowed); no coercion/default/removal/network refs/dialect fallback.

Invoke validates binding/catalog/schema **at dispatch**, inside stdio serialization.
Default 900000 ms deadline excludes stdio queue, HTTP covers request/body. Queued
cancellation dispatches nothing; active stdio abort/ambiguous closure permanently
fences admission and joins direct containment before outer stop, never self-join.
HTTP abort is request-local, not remote termination. Fully correlated consumed native
response remains known after later EOF; exact caller cancellation/publication fence
still applies. EOF alone does not invent process exit; exact runner observer supplies
terminal/unavailable facts, preserving failed owner and failure precedence. No
automatic restart/replay/remote continuity or hard wall-clock completion guarantee.

The live protocol mapper validates the full native envelope once. The converter
uses the validated JSON directly, retains admitted extensions and handles text
and images explicitly. It serializes other admitted blocks as canonical JSON text
in order without promoting nested image lookalikes.
Native isError alone supplies telemetry success before later conversion; a later
image/publication failure does not rewrite known native outcome. Safe diagnostics
stay tool-local, not duplicate event errors.48MiB wire,32MiB aggregate decoded source,
1 MiB complete projected nonimage and 512-byte ordinary error limits are not lossy
prefix paging. Native errors select no pixels. Process/presentation ownership remains
MCP service scope, not agent wait/kill capability. Shared browser context is disposable;
catalog readiness is observation, not guaranteed present connection/known delivery.

## Images: selection, materialization and inspection

`contracts/tool-result.ts` owns strict producer-neutral ordered text/image success
content; `image-normalization.ts` owns source/oriented/sent dimensions/invariants.
Workspace view_image adds admitted source label and matching strict metadata;
native MCP reuses neutral content without inventing workspace paths.
`tools/image-decode.ts` uses Sharp to decode a static image, apply orientation,
optionally resize and produce an sRGB PNG. Workspace `view_image` admits PNG/JPEG;
native MCP also admits WebP with matching declared MIME and strict canonical base64.
Sources are limited to 32 MiB and 40 million pixels, selected PNGs to 16 MiB.
The shared maximum dimension defaults to 1600.

Transient produced content crosses exact invoking-signal fence before real LLM
settlement publishes `images/<UUID>.png` via fresh-file primitive and canonical result
descriptors. External calls return call-local bytes instead. The conversation
descriptors select raw PNGs without a separate image index, family wrapper, scan or GC. Physical Files
excludes this subtree. Source/session ownership and repeated occurrence order survive.

`application/conversation-image-materialization.ts` follows selected original-source
descriptors and calls `materializeConversationImage` to bind request-local content.
In `persistence/conversation-image.ts`, `readConversationImageBytes` validates the
descriptor, reads the exact session's selected file, verifies byte length and SHA-256,
and requires a static PNG that decodes to the recorded dimensions. Provider
adapters are pure serializers. For primary successes with content, Responses and
Codex use `openAIToolResultOutput` to emit metadata then all ordered parts in
one call-linked `function_call_output`, even for text-only blocks. Chat keeps
the text-only tool result as a string linked by `tool_call_id`.

For image-bearing refine source, the projector removes `content` only from its
local metadata copy. One indivisible user `tool_bundle:<tool>` carries the
projected arguments and metadata followed by all ordered text and image parts.
Responses and Codex serialize those parts with `openAIContentParts`.
Each actual emission adds wire bytes/4 plus `2*ceil(width/32)*ceil(height/32)` raster
reservation under 32 MiB image-bearing request cap; this is approximate accounting,
not billing. Covered images leave active pixels; later folds inherit prose/tail.
Both composition and actual retained-image summary use independently check compatible
fixed summary capability even after tools are removed.

`AgentOperatorReadModelService` independently admits exact session/segment UUID/
version/result/content-index/image descriptor then uses strict byte reader. Missing/
changed/unavailable remains typed, no fallback source. After path and confidentiality
checks, Files uses `inspectStaticRaster` from `utils/static-raster` on fresh source
bytes and serves the original static PNG, JPEG or WebP for preview. Inspection,
tool normalization and the strict conversation reader share `rejectAnimatedPng`
from that entry. Browser caller-local ImagePreviewDialog owns
one abortable read/object URL, Fit/1:1, exact selected occurrences and focus/background
scroll. Optional normalization enrichment can fail without hiding typed actions;
Native MCP capture is a label, not schema source_path. Metadata/copy never fetch pixels.
Recorded selection/prepared request is not provider perception.

## Read models, transport and browser state

REST is authoritative; WebSocket carries lossy exact-resource freshness hints.
`operatorApiContracts` is the sole GET/POST request/status-response/auth registry,
shared by backend and web through operation-indexed types, not generated clients.
Only liveness/readiness are registry-public; API is `operator-session`. At mount
time, `ContractRuntime` uses `contract.auth` to attach a route-local `onRequest`
hook only to `operator-session` routes. On a match, routing and inherited hooks
such as the closing check run first and may end the request. If reached, the
route hook evaluates the shared policy once with the routed query; ordinary
denial returns the declared 401 before `preParsing` or body decoding. CORS
preflights, public and static routes, unmatched paths, observation WS, and the
separate Analyst MCP listener are outside this admission hook.
Fastify owns decoding errors after admission and before handler entry. Only
for a JSON parse `SyntaxError` matching the method and routed path of
`notices.broadcast`, `src/server/composition/fastify-app.ts` discards the
native error and passes `InvalidNoticeJson` to the error handler. After the
fatal uncertainty check it sends the schema-checked fixed 400 directly,
without default error logging or operation entry. Other decoding errors are
not operation results. Decoded notice rejection uses fixed issues rather
than validator text or submitted keys. On decoded inputs, `ContractRuntime` validates and
transforms params/query/body, returns the declared 400 with issues for ordinary
schema rejection, and projects allowlisted failure identity only after complete
schema admission, before invoking the narrow handler. Handler has headers/finish
hook, no status/send. Early denial and handler candidates share exact status-local
validation, mismatch evidence, failure normalization, and the ordinary final
send. Publication uncertainty goes immediately to the fatal boundary without an
ordinary failure log or response; an already-fatal stream bypasses normalization.
A handler-phase `WorkGcBusyError` maps to the declared 409 when present. Other
unexpected nonfatal pre-send computation failures produce an opaque 500 and
phase log. Non-streaming sends stay outside the computation catch, so final
transport/serializer failures belong to Fastify. Undeclared/malformed browser
responses fail before store/auth signaling. Query-free Pino request URL avoids
ticket logs. Static SPA/docs and ticket-or-disabled observation WS are separate
boundaries; no socket submits work.

### Source-adjacent egress

Each owner projects its declared fields and private slots. Generic projection
preserves ordinary text and own JSON members; neither settlement, historical
reads nor browser rendering guesses which strings or names are secrets.
Card/process, event and control shapes still omit their private containers.
Record/card projections still precede comparison. Protected path checks,
authentication and URL-slot projection remain separate from ordinary data.

Effective config omits provider/account base URLs, masks keys and MCP environment
values and projects HTTP MCP URLs. The configuration authority owns source-free
read and validation errors. Invocation presentation projects actual private
connection and Webfetch URL slots independently of execution, even on rejected
calls. Local MCP HTTP dispatch failures are replaced at the transport, not at
the config presenter; remote result prose follows its own contract.

The provider attempt classifies a direct Fetch rejection before replacing the
diagnostic for exchange and terminal delivery. Received response classification
uses original evidence. Attempt-local exact active-credential protection
projects ordinary visible output; indivisible replay or executable material
with a concrete match is refused before acceptance, not edited. Chat summary
control keeps a transient classification separate from the exchange display.
`classifyDirectProviderFailure` selects refusal diagnostics from the transport
owner's direct fields before `llm-provider-attempt.ts` records them. Provider
exchange publication and outbound projection carry those diagnostics independently
of conversation reads; neither derives them from the private marker.

Only the actor's pinned second-refusal marker retains the exact parser-selected
private response (empty under image suppression), with no second copy for display.
The conversation outbound owner, `projectCanonicalConversationRow`, validates the
private row and emits only allowlisted metadata in `AgentConversationEntrySchema`.
Current, historical, exact-message and diagnostic readers reuse that boundary;
reopen requires no credential lookup and does not relax operator authentication.
Model and summary input use fixed synthetic text and the locator, not the body;
inherited refusal facts retain identities for the synthesized notice, not a copy
of the original marker. The rendered timeline also uses fixed text and locator.

Successful navigation data is independently parsed against the strict shared
target/intent contract immediately before browser route effects, requiring exact
tool correspondence. Invalid/cross-wired/failed/unknown results cannot navigate;
opaque historical payload inspection does not bypass this effect admission.

### Granular card, session and evidence resources

CardsReadModelService supplies separate immediate hierarchy, selected detail,
compiled descriptors/exact records, history/version/diff. Hierarchy reads immediate
membership once and projects compiled permitted_child_types; current semantic order
filters complete active carrier through exact live children. No aggregate index/cache.
At depth d exact path consumes d+1 heads/selections; history adds reached predecessors,
records their selected documents. Writes avoid history-sized copies, not body/pointer-
size work or indefinite immutable accumulation. Virtual Files is exact linked semantic
card/record content, never raw head/index/mailbox or fallback filesystem access.
Current card wrapper is versionless/head-identified; historical/tombstone wrapper 4
is projection, not another durable family.

Agent read model derives inventory from configured globals/active cards, direct known
session from current/tombstone type and exact session grammar, without enumerating
sessions. One request-local executing-session map supplies active/busy, not transcripts/
app logs/browser joins. Started_at comes from index; exact history access remains
lifecycle-ungated. Current/history both validate canonical data then exclude private
rows and project safe opaque results. Cursor/version selection follows complete
validation.

For a card session, `getCurrentInstructions` reads the exact committed card to
resolve ownership and type (the retained `final_card` for a tombstone), then
checks the agent name against that type's `cardSessionAgentNames`. It renders
every matching node in declaration order, even when several share one session.
Global sessions use the selected global binding. Both paths use **loaded**
templates without reading prompt files, conversations or evidence. Neither
includes dynamic context, tools or wire bodies or invokes a provider.
The initially closed browser disclosure owns abort/discard/reopen/Refresh.
Same-session segment updates do not refetch it. Historical text remains separate.

`InvocationService` observes entry to and exit from its actual retry sleep. The
current `InvocationOperation` owns the observation for both ordinary provider work
and internal compaction folds. The card process, Analyst or Oversight projects it
through its exact source-session `ExecutingLlmSnapshot`.
`captureExecutingLlmSnapshots` reads installed owners without creating a session;
`agents.detail` projects `provider_wait` from the same captured snapshot as the
unchanged nested summary. No wait data is added to inventories or durable history.
Each positive sleep freezes one `ProviderWait`. Its required nullable `outage`
describes the earliest pending local outage even if a finite check owns the
sleep. In contrast, `outbound_http_retry_wait` carries streak fields only for
an outage owner, otherwise the finite deadline. Both use the selected reason;
the log includes request correlation only when known. Wake or abort clears the
observation and revocation hides it.

Execution read model strictly consumes lazy non-LLM history then selects bounded rows/
invocation/file reference. Preview/download delegates same Files confidential text
owner, not raw capture. Events read complete app log then filter/page; Errors are
explicit runtime diagnostics/actionable errors/failed MCP, never direct-control
informational events. Control actions/external receipts are separate bounded
observations, not delivery/effect ledger. Content-policy endpoint follows exact linked
history/tombstones and refusal metadata; it has no bootstrap/reconnect UI store/banner.
Doctor alone converts ordinary one-cards-read failure to fixed diagnostic 200, preserving
publication fatality first. Workflow presentation projects compact per-type
topology, immutable for the workflow installed at server startup.
Debug Graphs projects rich installed declarations/bindings without body/path/
accounts, not a reconfigure disk view.

### Freshness and request owners

Owners call typed SyncHub picks after known publication: runtime; exact card scope;
Agent membership; conversation UUID/version/last physical row; primary exchange.
No EventBus, event freshness, Files/Processes/Timeline topic or write authority.
Card changes invalidate detail/history/diff/own children and known parent children;
tombstone adds declared records, accepted record only its exact name. Initial pre-link
bootstrap/no-op/failed writes emit none. Conversation first publication adds membership;
summary evidence emits no primary exchange hint. Coalescing uses last accepted arrival,
not numeric max ordinal.

An isolated wait change uses the existing Agent-membership hint for the source
card or exact global session. The card binding does not invalidate runtime for
`wait-only`; ordinary ownership changes still do. The socket routes membership
to `agents` and, for card scope, to matching `card-agent-sessions`, not to a
conversation lease. The hint carries no wait data and needs no durable append.

The Pinia store in `web/src/stores/workflowPresentation.ts` synchronously
replaces its entry map on each transition to `connected`, including the first
open if REST ran ahead of the socket. Even a same-server reconnect can cost
another GET. This boundary neither identifies the server nor makes workflow,
runtime and session reads an atomic snapshot.

`CardFlowHeader.vue` and `ParticipantRail.vue` watch the selected entry's
identity. Mounted consumers fetch on replacement; unused types wait until
selected again. Each exact type's entry owns the accepted value, error and
pending promise. Consumers share a pending read or retry and reuse a matching
success. Failure does not trigger a retry loop. Each request writes its result
or error and clears pending only on the entry it captured, so an earlier read
can neither delay nor overwrite its replacement.

### Exact SyncHub debounce policy

<!-- saivage:value-contract:sync-debounce:start -->
```text
constant.sync-hub-debounce-ms = {"unit":"milliseconds","value":75}
```
<!-- saivage:value-contract:sync-debounce:end -->

### Subscription leases

Follow `src/server/live-sync-socket.ts` to `web/src/sync/client.ts`.
LiveSyncSocket owns connection-local acknowledged exact-key leases for global/card
membership/conversation/exchange. Replacement subscribe precedes ack, stale unsubscribe
cannot remove successor; close loses all leases. Browser consumers share one wire
subscription and acknowledgement per lease key but each registration has its own
baseline, callback flight and pending hint. Its baseline precedes its own pending
reconciliation; a late registration gets a fresh baseline without earlier backlog.
On the `agents` lease, mixed pending scopes broaden to null; one repeated scope stays
scoped. An inventory callback cannot delay selected detail. Lease generations
prevent old callback completions from scheduling more work on a new lease.
Consumers guard their own state updates. Ordinary non-Cards refetch registrations
use one active plus latest trailing function; Cards has its separate
invalidation/reconnect branch.

In Cockpit, the visible `CardOverviewFacet.vue`, `ParticipantRail.vue` or
`CardEvidenceFacet.vue` owns the card's membership registration. An immediate
card ID watcher pairs `openCardAgentSessions` with a scope in
`web/src/stores/cardAgentSessions.ts`. The store synchronously cancels pending
reads when `connectionState` leaves or enters `connected`. The latter also
cancels a **Retry** still pending when the socket reopens. For each pending
read the store advances the scope's request generation before aborting, so
late success, failure and cleanup cannot change the list, error or loading
state. The watcher starts no read. The same scope retains its rows and error,
and the rail keeps its one automatic focus decision per registration.

On card change or unmount, the card ID watcher's cleanup closes the registration
and releases the captured card's scope. Release cancels any pending read and
removes the scope. Even a same-card facet switch starts with a fresh pending
list, so late responses cannot populate the replacement view.

This scope neither supplies the **System > Agent sessions** inventory in
`web/src/stores/agents.ts` nor owns exact session readers. A current membership 404
clears the Cockpit list and reports an error; the System inventory instead
removes the affected card partition. Neither is a card-detail admission decision.

### Runtime and card requests

The stores in `web/src/stores/runtime.ts` and `web/src/stores/cards.ts`
accept different observations. RuntimeStore accepts the independently sampled `GET /api/state` and `runtime.status`
results as a pair for the winning request epoch. The accepted `runtime.status`
response owns observed lifecycle, current-card selection and card workflow positions.
Null `currentCardId` means no card was observed as current. Null `/api/state.runtime`
leaves PID and start time unavailable even if status reports running with a card
selected. A refresh failure retains the last accepted pair and its browser
acceptance time; a validated denial from either read takes precedence in
presentation until paired success. Socket state is independent.

CardStore owns
parent-keyed hierarchy, selected detail, ordered exact record slots and independent
catalog/version/diff. Each request owner/AbortController compares exact identity on
success/error/finally. Reset, card departure and panel close call `clearCardHistoryState`
to abort outstanding History reads and clear their results. On version selection, CardStore sets
the selected version, then calls `startEntry` and `startDiff` in order. Each aborts
its own previous request before starting its replacement. Record current responses
never overwrite captured historical/diff fields. Exact detail 404 clears subordinate
admission; optional record absence differs from canonical damage. Reconnect refreshes
only accepted mounted scopes, skipping failed-stale until Retry; no fanout/preload.
Deep reveal traverses accepted nonstale slices with ephemeral action token, bounded
by card depth. Display paths derive loaded sibling order, never identity normalization.

### Agent inventory

In `web/src/stores/agents.ts`, the current full-list controller determines whether an
inventory read is pending. `sessionsLoaded` distinguishes initial loading and
errors from refreshes and warnings. Each current full-list failure replaces
the previous message and authorization status together. An accepted full list,
even an empty one, establishes the baseline and clears the failure. Only the
current generation can settle the read or clear its controller.

Starting and accepting a full list both cancel outstanding membership requests.
Targeted hints update only the named card partition or global session; they
neither establish a full baseline nor clear list feedback.

### Selected conversation

`conversation-file.ts` exposes the first envelope's non-genesis row count
from the existing validated read. For compacted and restarted segments,
`agent-conversation-read-model.ts` excludes private rows from that count,
looks up the direct source UUID in the selected index and identifies any
inherited notices before cursor slicing. `agent-operator-read-model.ts`
adds these whole-segment coordinates as `segment_context.timeline` only
to current and exact-history REST responses. No predecessor body read,
durable field or change to tool or model context is needed.

`useSelectedConversation` owns
an `agents` registration for selected detail independently of its transcript lease.
An acknowledged baseline or relevant membership hint triggers `agents.detail`; the
selection token, acknowledged lease nonce and request flight fence acceptance in
`stores/agents.ts`. Conversation reads and inventory callbacks do not drive or
block selected detail.
Card Conversations owns its own store/lease. Selected conversation and Analyst share
tail request/cursor core, not selection/send ownership. Append needs exact segment
UUID/version; segment-changed 409 rebases cursorless once. Explicit history ignores current
hints. On mount, `useSelectedConversation` claims the selection token. Its immediate
watcher on the optional route version ref can start an exact segment read before
either subscription opens. The initial current transcript read waits for the
conversation subscription’s acknowledgement, independently of selected detail.
Token and epoch checks guard against delayed cleanup even when the session ID
stays the same; exchange has a separate token. Analyst panel owns
acknowledged handoff/transcript lifetime, AppShell only configured identity arbitration.
Inspector/panel swap waits teardown tick. Busy removes only optimistic send and
restores captured draft only if empty; no server queue or socket acknowledgement.

`stores/conversation-fetch.ts` separates inherited notices from physical
entries and avoids incremental reads from notice-only cursors. Both `agents`
and `analystChat` expose the accepted `conversationPage`. Optimistic Analyst
messages render separately at the end. `useConversationHistory` owns only
supplemental history for a mounted current pane. It requests one exact
predecessor at the older edge, without changing selection or opening another
subscription. Replacement, departure and authorization loss invalidate the
request; ordinary appends to the same page do not.

`SelectedSegmentContext.vue` distinguishes restart from compaction even
without messages. `conversation-window.ts` checks session, predecessor
ordinal and UUID. Restart has zero retained entries and no cutoff: the
complete physical public source contributes, even when empty. Live replacement
detaches the former page until an exact source read verifies it extends the
observed prefix. For compaction the window compares every public row after
the covered-through ID with the successor's
retained prefix, in order and by value. A live direct successor can keep the
verified window immediately. If the former page may lack final appends, the
pane shows the successor alone and requests the exact source once. Reattaching
older slices requires the observed prefix unchanged and both adjoining
overlaps verified. A late success prepends to the then-current tail; it never
replaces it. A conflict stops the join. Skipped generations, rollback or a
different source identity discard unsupported history without chasing gaps.

### Cockpit and System lifetimes

Cockpit is one route owner for home/card/exact session, resolving session first;
global creates no card context and readable conversation may survive unavailable
card context. Five facets are Overview, Conversations, Executions, Records & History,
Evidence. Overview reuses record/session owners, not a correctness/completion/wait-
reason oracle. Executions owns selection/file abort boundaries. Evidence catalog
uses local direct promises; **not every facet** inherits owned-fetch fencing.
`createOwnedFetch` handles its consumers' instance-local current request only;
Cards, graph, directory, inventory and conversation owners keep separate contracts.
Current-card orientation is an independent last-known detail plus runtime-admission
observation, no atomic synchronization/polling. `SystemView` owns section
lifetimes; panels emit typed events and hidden sections own no automatic work.
The `activeSection` watcher registers the inventory consumer with `openAgents`
only for `participants`. On section exit or unmount, watcher cleanup unregisters
that consumer and calls `releaseSessions()` to invalidate and abort inventory
requests and immediately clear partitions, rows, baseline, pending state and
failure. Re-entry registers a consumer, not an unconditional list read.
Errors selection/re-entry and explicit Refresh use the same store request owner
and `GET /api/debug/errors`; the store stamps browser receipt time only on accepted
success, including an empty response. Doctor manual, MCP no polling, Events
explicit refresh/pages.

### Files routing and store

Follow `web/src/views/FilesView.vue` and `web/src/stores/files.ts` for
the distinction between route resolution, listing and preview.
The operator router alone corrects Files root mismatches before navigation commits,
including on query-only changes. Source previews bypass correction. The mounted
`FilesView` resolves the committed path and cancels superseded resolutions.
The Files store tracks each root's listing, error and age separately from preview
state. Reconnect joins a pending route resolution if one exists. Otherwise it
refreshes the represented listing and any still-selected preview, or just the
source preview, without replacing the route with a default root. Only an
accepted listing resets its 30 s age timer, not a preview or callback.

### Files backend admission

In `src/application/read-models/`, `workspace-file-read-model.ts` owns
[admission](../spec/system-specification.md#files-admission) and logical record
requests; `canonical-card-files-read-model.ts` projects virtual paths from
committed selections. Lexical and resolved privacy/card reservation precedes generic stat/content; exact ENOENT alone
is absence and indeterminate classifier fails closed. Card aliases never fall through.
Selected-config aliases use effective projection; another protected default YAML
has no raw or substituted config view. Text keeps missing, directory and virtual
dispatch before refusing remaining physical regular-file content with a reserved
publication basename on either admitted spelling. Raw-only image routes refuse
the lexical basename before candidate I/O; the alias target check still precedes
load. This does not classify leftovers or filter directory listings.
Ordinary physical text reads check the raw 1 MiB cap and apply the whole-buffer
UTF-8/NUL/control heuristic, preserving BOM/CRLF on decode. After admission and
the metadata size check, both ordinary and publication-shaped selected-config
requests read the authority path once and enforce the inclusive 1 MiB cap on
the actual source bytes used for YAML parsing. Only the ordinary selection
applies the text heuristic; the shaped selection uses normal authority UTF-8
decoding. Both return projected effective JSON on success, never source text.
The source cap does not measure serialized JSON. Images are separate fresh
ordinary raster admission. The virtual `.md` preview cap does **not** apply to
logical record URLs. See [selection, byte limits and metadata](../spec/system-specification.md#virtual-files-and-record-selections).
No raw capture/config/attic bypass.

### Browser presentation and build ownership

Browser producers select syntax by source, not by inspecting string contents.
`web/src/utils/tool-presenters/presenters.ts` marks the decoded `run_command`
string as a shell block and supplies inline JSON hints for selected session
message kinds and control-action parameter summaries. `ToolSemanticSection`
passes block languages to `CodeBlock`; `InlineParts` handles inline JSON.
`CardExecutionsFacet` passes the script directly as shell and serialized facts
as JSON. `WorkflowRoutes` and `ActionsPanel` select JSON for test literals
and parameter summaries respectively.

Under `web/src/`, `components/content/JsonText.vue` uses `utils/json-tokens.ts`
and `components/content/ShellText.vue` uses `utils/shell-tokens.ts`. Both render
original slices as escaped Vue text nodes, without an HTML or value roundtrip.
Above `HIGHLIGHT_LIMIT` in `utils/highlight-limit.ts` (1,000,000 UTF-16 code
units), both skip tokenization and render the exact plain string. `CodeBlock`
owns block layout, the size notice and copy from its `code` prop, not the DOM.

Shared MarkdownText transforms references outside code, synchronously parses GFM
then DOMPurify-sanitizes HTML string; sanitizer does not bound parse cost.
`projectWindow` contributes each predecessor through the next cutoff inclusive,
then the current physical page. A boundary sits at the segment's cumulative
start plus its retained count, before visibility filtering. Equal positions
keep version order. Carried rows map to their newest contributing copy, even
across several compactions. Anchors, inline reveals and images use the owning
session, ordinal, UUID and row ID. Historical slice presentations can be reused
while their boundary positions stay unchanged.

Within each slice, conversation association uses session/source/call, retains both physical anchors and
source order while rendering matched pair once at call position. Nonadjacent results
show later-result provenance. Unknown/missing data stays inspectable/unavailable,
never inferred success/liveness; disclosures stay in one transcript scroll surface,
no invented virtualizer or persisted reading-position model. Same selection retains
ephemeral state; departure resets. Request/Result safe originals are not raw secrets.

In Cockpit, `AgentConversationView.vue` reserves inline space beside the
accepted current segment's orientation label for **Refreshing conversation…**.
Hiding the text while idle keeps the transcript in place without asking the
shared timeline to compensate for refresh status changes.

`useAgentTimeline` counts growth of the live physical tail, not changes in
displayed history. It measures the pane just before Vue patches the transcript.
After initial positioning, it follows accepted live tail updates and replacements
from the previous bottom. `followResize` compensates for a shorter viewport
only if the follower's scroll offset is unchanged and the current content
would still end in view at the old height. Opening inline evidence can grow
both the pane and its content without triggering a scroll to the end.
Away from the bottom, a splice preserves the first visible row or boundary
by its measured offset within that pane. For both **Compaction** and
**Conversation restarted**, `SelectedSegmentContext.vue` passes the toggled
summary through `ConversationTimeline.vue` to `useAgentTimeline` as the anchor.
An unmappable replacement shows the older edge and reports the lost
position rather than matching by ID alone. Image inspection and Cockpit
navigation take precedence; newer positioning cancels deferred scroll work.

Root/web manifests and locks own separate dependencies. Matched Vue core patches
cover root SFC semantic analysis/docs SSR and web runtime/plugin compilation;
language-tools/test-utils/devtools have independent compatibility. Static roots derive
executing source/dist module layout, not cwd/ancestor names. Build/serving checks
belong to [validation](../validation.md), including public /docs and unknown-route 404.
No runtime OpenAPI generator, prompt editor, generic plugin registry or compatibility
redirect surface exists.

## Lifecycle exclusion and CLI delegation

Lock classification is exactly missing, verified live, positively dead,
indeterminate and malformed; no outcome authorizes removal/takeover. Acquisition
establishes canonical root/identity/process start, then .saivage/locks parents with
ordinary defaults and exact EEXIST directory proof. Missing bound identity fails
before layout. Lock creation is known empty namespace; record write/sync uncertainty
is fatal. Ordinary failure releases exact owned handle without undoing prior
config/identity/generated effects; uncertainty permits no release.

CLI status/pause/resume/stop/restart delegates only verified live published endpoint/
auth. Null endpoint says only active lifecycle owner; runtime control unavailable.
Missing/dead status is stopped, Stop already-stopped/not-contained, Pause/Resume fail;
dead directs manual repair. Malformed/indeterminate fails closed. Client never
rediscovers flags/YAML/env/defaults or falls back after REST/auth/schema failure.
Disabled auth omits Authorization; bearer requires nonblank header token. Offline
control never reads/mutates runtime state. [Runtime control](../runbook/runtime-control.md)
owns operator next actions.

## Source-derived reference

These exact inventories remain at this canonical owner for source-parity guards.
They are lookup data, not another runtime registry. Operational procedures are in
the runbook; human configuration lookup belongs to the configuration documentation.

### Operator routes

For `runtime.gcWork` and `runtime.gcWorkStatus`, see the
[POST stream and result](../spec/system-specification.md#work-gc-request-and-result),
[GET status](../spec/system-specification.md#online-work-gc-status) and
[transport owners](#work-gc-transport-and-settlement).

<!-- saivage:operator-routes:start -->
| Route | Purpose | Source |
|---|---|---|
| `GET /api/agents` | Active compiled-workflow session summaries. | `src/contracts/operator-api-agents.ts:591` |
| `GET /api/agents/:id` | Exact known session detail: summary and nullable provider wait. | `src/contracts/operator-api-agents.ts:603` |
| `GET /api/cards/:id/agent-sessions` | One active card's session summaries. | `src/contracts/operator-api-agents.ts:658` |
| `GET /api/cards/:id/executions` | Bounded chronological non-LLM execution rows. | `src/contracts/operator-api-executions.ts:139` |
| `GET /api/cards/:id/executions/:invocationId` | Exact invocation evidence, not liveness. | `src/contracts/operator-api-executions.ts:163` |
| `GET /api/cards/:id/executions/:invocationId/files/:fileKey` | Selected bounded Files text and source; the attachment uses the same text. | `src/contracts/operator-api-executions.ts:268` |
| `GET /api/cards/:id/executions/:invocationId/files/:fileKey/download` | Same confidential text as attachment. | `src/contracts/operator-api-executions.ts:286` |
| `GET /api/agents/:id/conversation` | Current segment with exact segment cursor. | `src/contracts/operator-api-agents.ts:674` |
| `GET /api/agents/:id/current-instructions` | All matching loaded static bindings. | `src/contracts/operator-api-agents.ts:573` |
| `GET /api/agents/:id/conversation/versions` | Indexed segment catalog. | `src/contracts/operator-api-agents.ts:619` |
| `GET /api/agents/:id/conversation/versions/:version` | Exact indexed segment. | `src/contracts/operator-api-agents.ts:636` |
| `GET /api/agents/:id/llm-exchange` | Latest primary exchange. | `src/contracts/operator-api-agents.ts:693` |
| `POST /api/auth/ws-ticket` | WebSocket ticket. | `src/contracts/operator-api-auth.ts:20` |
| `GET /api/chat` | Configured global Analyst identity/availability. | `src/contracts/operator-api-chats.ts:105` |
| `POST /api/chat` | Internal Analyst submission. | `src/contracts/operator-api-chats.ts:117` |
| `GET /api/workflows/:cardType/presentation` | One installed type's presentation topology. | `src/contracts/operator-api-workflows.ts:106` |
| `GET /api/config` | Redacted effective configuration. | `src/contracts/operator-api-config.ts:128` |
| `GET /api/providers` | Process-local routing/capability observation. | `src/contracts/operator-api-config.ts:140` |
| `GET /api/control-actions` | Bounded Analyst action evidence. | `src/contracts/operator-api-config.ts:152` |
| `GET /api/external-tool-calls` | Body-free settled external receipts. | `src/contracts/operator-api-config.ts:116` |
| `GET /api/events` | Authenticated retained-event query. | `src/contracts/operator-api-events.ts:46` |
| `GET /api/files` | Privacy-admitted listing. | `src/contracts/operator-api-files-debug.ts:348` |
| `GET /api/files/content` | Admitted projected text. | `src/contracts/operator-api-files-debug.ts:364` |
| `GET /api/files/image` | Fresh ordinary static raster bytes. | `src/contracts/operator-api-files-debug.ts:329` |
| `GET /api/agents/:id/conversation/images` | Exact descriptor-selected recorded occurrence. | `src/contracts/operator-api-agents.ts:545` |
| `GET /api/mcp/tools` | Server/tool hierarchy. | `src/contracts/operator-api-mcp.ts:94` |
| `POST /api/mcp/servers/:name/start` | Start/install/complete discovery. | `src/contracts/operator-api-mcp.ts:77` |
| `POST /api/mcp/servers/:name/stop` | Stop/join retained owner. | `src/contracts/operator-api-mcp.ts:83` |
| `POST /api/mcp/servers/:name/restart` | Nonatomic stop then fresh start. | `src/contracts/operator-api-mcp.ts:89` |
| `POST /api/mcp/servers/:name/scope` | Dynamic policy-only publication; connection preserved. | `src/contracts/operator-api-mcp.ts:80` |
| `GET /api/processes` | Process observations. | `src/contracts/operator-api-processes.ts:221` |
| `POST /api/notices` | Publish an operator broadcast for later session presentation. | `src/contracts/operator-api-runtime-cards.ts:570` |
| `GET /health` | Public liveness. | `src/contracts/operator-api-runtime-cards.ts:586` |
| `GET /health/ready` | Public readiness. | `src/contracts/operator-api-runtime-cards.ts:594` |
| `GET /api/state` | Runtime/project without inventory. | `src/contracts/operator-api-runtime-cards.ts:602` |
| `GET /api/runtime/content-policy` | Read-derived refusal count/latest locator. | `src/contracts/operator-api-runtime-cards.ts:614` |
| `GET /api/cards/:id/children` | Immediate active hierarchy slice. | `src/contracts/operator-api-runtime-cards.ts:626` |
| `GET /api/cards/:id` | Selected current detail. | `src/contracts/operator-api-runtime-cards.ts:642` |
| `GET /api/cards/:id/records` | Compiled record descriptors. | `src/contracts/operator-api-runtime-cards.ts:658` |
| `GET /api/cards/:id/records/:name` | Exact current effective record. | `src/contracts/operator-api-runtime-cards.ts:674` |
| `GET /api/cards/:id/records/:name/history` | Accepted-record catalog. | `src/contracts/operator-api-runtime-cards.ts:694` |
| `GET /api/cards/:id/records/:name/versions/:version` | Exact accepted document. | `src/contracts/operator-api-runtime-cards.ts:710` |
| `GET /api/cards/:id/records/:name/diff` | Projected record comparison. | `src/contracts/operator-api-runtime-cards.ts:730` |
| `GET /api/cards/:id/history` | Sparse ordinary history catalog. | `src/contracts/operator-api-runtime-cards.ts:752` |
| `GET /api/cards/:id/history/:version` | Exact ordinary/tombstone artifact. | `src/contracts/operator-api-runtime-cards.ts:768` |
| `GET /api/cards/:id/diff` | Projected card comparison. | `src/contracts/operator-api-runtime-cards.ts:784` |
| `GET /api/runtime/status` | Supervisor runtime observation. | `src/contracts/operator-api-runtime-cards.ts:801` |
| `POST /api/runtime/pause` | Bodyless cooperative Pause. | `src/contracts/operator-api-runtime-cards.ts:813` |
| `GET /api/runtime/gc-work/status` | Bearer-required RAM observation of the current online collection, not its result. | `src/contracts/operator-api-work-gc.ts:29` |
| `POST /api/runtime/gc-work` | Explicit live-server work preview or deletion with transient NDJSON progress/result; collection requires paused/stopped execution. | `src/contracts/operator-api-work-gc.ts:43` |
| `POST /api/runtime/resume` | Bodyless same-Run Resume. | `src/contracts/operator-api-runtime-cards.ts:826` |
| `POST /api/runtime/stop-project` | Bodyless project containment. | `src/contracts/operator-api-runtime-cards.ts:840` |
| `POST /api/runtime/restart-server` | Exact-confirmation authenticated restart. | `src/contracts/operator-api-runtime-cards.ts:853` |
<!-- saivage:operator-routes:end -->

### Internal debug routes

<!-- saivage:internal-debug-routes:start -->
| Route | Purpose | Source |
|---|---|---|
| `GET /api/debug/doctor` | Authenticated bounded card diagnostic. | `src/contracts/operator-api-files-debug.ts:414` |
| `GET /api/debug/errors` | Explicit error projection. | `src/contracts/operator-api-files-debug.ts:390` |
| `GET /api/debug/graphs` | Non-disclosing installed workflow projection. | `src/contracts/operator-api-files-debug.ts:402` |
<!-- saivage:internal-debug-routes:end -->

### Agent tools

Rows compare alphabetically normalized membership of the registered default
`lean`, not operational order. The fixed `shipped-role-inventories` claim
compares ordered inventories in two OFF groups: `classic-typed` selects
`resolve_workspace_url` after `read` for Planner, Executor and Reviewer.
Relative to `classic-typed`, `lean` keeps Analyst, Oversight,
Executor and Reviewer, duplicates the Reviewer inventory for Design Reviewer,
gives Manager the Planner inventory plus `restart_child_conversation`
immediately after `reopen_card`, and removes `create_card`, `edit_card`,
`cancel_card`, `activate_card` and `reopen_card` from Lean Planner. Thus no
tool is exclusive to the `planner` identity across bundles. Equal tool names
do not imply equal resource grants.
The verifier materializes all three registered templates through a freshly emitted,
statically linked observer; it supplies synthetic provisioning to `classic-git`,
not a real project.
Compared with `classic-typed`, `classic-git` omits all three resolver grants;
its Analyst excludes run_command/wait_process/kill_process and the three default
MCP tools, while Executor adds `checkpoint_source` and optional git-correction.md
permission on every type. Other role inventories are unchanged. The tool-union and
exclusive-role guards include this separately validated native selection.
Classic shared factory, contracts Oversight policy and actual binding own order;
`emit_result` is workflow-generated. Optional MCP tools remain explicitly selected,
not default grants. Shared reopen spelling never aliases scoped contracts.

<!-- saivage:agent-tools:start -->
| Agent | Tools | Source |
|---|---|---|
| `planner` | `diff_card_versions,edit,get_card,get_card_version,get_tree,glob,grep,list_card_versions,list_cards,list_observed_collections,query_observed_collections,read,read_record_version,resolve_workspace_url,webfetch,websearch,write` | `src/config/system-templates/lean/template.ts:241` |
| `design-reviewer` | `diff_card_versions,edit,get_card_version,glob,grep,list_card_versions,list_observed_collections,query_observed_collections,read,read_record_version,resolve_workspace_url,skill,view_image,webfetch,websearch,write` | `src/config/system-templates/lean/template.ts:242` |
| `manager` | `activate_card,cancel_card,create_card,diff_card_versions,edit,edit_card,get_card,get_card_version,get_tree,glob,grep,list_card_versions,list_cards,list_observed_collections,query_observed_collections,read,read_record_version,reopen_card,resolve_workspace_url,restart_child_conversation,webfetch,websearch,write` | `src/config/system-templates/lean/template.ts:243` |
| `reviewer` | `diff_card_versions,edit,get_card_version,glob,grep,list_card_versions,list_observed_collections,query_observed_collections,read,read_record_version,resolve_workspace_url,skill,view_image,webfetch,websearch,write` | `src/config/system-templates/lean/template.ts:244` |
| `executor` | `apply_patch,diff_card_versions,edit,get_card_version,glob,grep,kill_process,list_card_versions,list_observed_collections,mcp_server_control,mcp_tool_call,mcp_tools,query_observed_collections,read,read_record_version,resolve_workspace_url,run_command,skill,view_image,wait_process,webfetch,websearch,write` | `src/config/system-templates/classic-shared.ts:300` |
| `analyst` | `apply_patch,cancel_card,create_card,delete_card,diff_card_versions,edit,get_card,get_card_version,get_status,get_tree,glob,grep,kill_process,list_agent_sessions,list_card_versions,list_cards,list_observed_collections,list_processes_tool,mcp_server_control,mcp_tool_call,mcp_tools,navigate_back,navigate_workspace,pause_runtime,query_observed_collections,queue_notification,read,read_agent_session,read_control_actions,read_record_version,read_runtime_errors,read_runtime_events,reconfigure,reopen_card,restart_server,resume_runtime,run_command,show_config,skill,start_project,stop_project,view_image,wait_process,webfetch,websearch,write` | `src/config/system-templates/classic-shared.ts:177` |
| `oversight` | `diff_card_versions,get_card,get_card_version,get_status,get_tree,glob,grep,list_agent_sessions,list_card_versions,list_cards,list_processes_tool,queue_notification,read,read_agent_session,read_record_version,read_runtime_errors,read_runtime_events` | `src/contracts/oversight-tool-policy.ts:2` |
<!-- saivage:agent-tools:end -->

### Exact shipped tool identities

The observer parses materialized configurations with the source and effective
schemas and rejects duplicate ordered grants. Separate structural guards follow
exact registry and factory ownership, native graph ownership, source prompt
selection and the frozen Oversight policy; observed Oversight order must match
that policy. The observer's literal named imports remain visible to the unchanged
export-consumer guard. Selected source-path evidence identifies semantic and
structural owners, not every transitive compiler dependency.

Actual invocation-projector/browser-presenter gates, sorted membership, configured
order, optional identities and scoped exclusivity are separate claims, not a
second executable catalog.

<!-- saivage:value-contract:tool-identities:start -->
```text
tools.shipped-role-inventories = {"groups":[{"agents":[{"name":"analyst","tools":["create_card","reopen_card","queue_notification","get_status","start_project","pause_runtime","resume_runtime","stop_project","restart_server","navigate_workspace","navigate_back","show_config","reconfigure","read_runtime_events","read_runtime_errors","read_control_actions","list_processes_tool","list_agent_sessions","read_agent_session","cancel_card","delete_card","list_cards","get_card","get_tree","list_card_versions","get_card_version","diff_card_versions","read_record_version","read","view_image","write","edit","glob","grep","apply_patch","run_command","wait_process","kill_process","websearch","webfetch","skill","list_observed_collections","query_observed_collections","mcp_tool_call","mcp_server_control","mcp_tools"]},{"name":"design-reviewer","tools":["read","resolve_workspace_url","view_image","write","edit","glob","grep","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","skill","list_observed_collections","query_observed_collections"]},{"name":"executor","tools":["read","resolve_workspace_url","view_image","write","edit","glob","grep","apply_patch","run_command","wait_process","kill_process","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","skill","list_observed_collections","query_observed_collections","mcp_tool_call","mcp_server_control","mcp_tools"]},{"name":"manager","tools":["create_card","edit_card","cancel_card","activate_card","reopen_card","restart_child_conversation","list_cards","get_card","get_tree","read","resolve_workspace_url","write","edit","glob","grep","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","list_observed_collections","query_observed_collections"]},{"name":"oversight","tools":["get_status","list_cards","get_card","get_tree","list_card_versions","get_card_version","diff_card_versions","read_record_version","read","glob","grep","read_runtime_events","read_runtime_errors","list_processes_tool","list_agent_sessions","read_agent_session","queue_notification"]},{"name":"planner","tools":["list_cards","get_card","get_tree","read","resolve_workspace_url","write","edit","glob","grep","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","list_observed_collections","query_observed_collections"]},{"name":"reviewer","tools":["read","resolve_workspace_url","view_image","write","edit","glob","grep","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","skill","list_observed_collections","query_observed_collections"]}],"templates":["lean"]},{"agents":[{"name":"analyst","tools":["create_card","reopen_card","queue_notification","get_status","start_project","pause_runtime","resume_runtime","stop_project","restart_server","navigate_workspace","navigate_back","show_config","reconfigure","read_runtime_events","read_runtime_errors","read_control_actions","list_processes_tool","list_agent_sessions","read_agent_session","cancel_card","delete_card","list_cards","get_card","get_tree","list_card_versions","get_card_version","diff_card_versions","read_record_version","read","view_image","write","edit","glob","grep","apply_patch","run_command","wait_process","kill_process","websearch","webfetch","skill","list_observed_collections","query_observed_collections","mcp_tool_call","mcp_server_control","mcp_tools"]},{"name":"executor","tools":["read","resolve_workspace_url","view_image","write","edit","glob","grep","apply_patch","run_command","wait_process","kill_process","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","skill","list_observed_collections","query_observed_collections","mcp_tool_call","mcp_server_control","mcp_tools"]},{"name":"oversight","tools":["get_status","list_cards","get_card","get_tree","list_card_versions","get_card_version","diff_card_versions","read_record_version","read","glob","grep","read_runtime_events","read_runtime_errors","list_processes_tool","list_agent_sessions","read_agent_session","queue_notification"]},{"name":"planner","tools":["create_card","edit_card","cancel_card","activate_card","reopen_card","list_cards","get_card","get_tree","read","resolve_workspace_url","write","edit","glob","grep","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","list_observed_collections","query_observed_collections"]},{"name":"reviewer","tools":["read","resolve_workspace_url","view_image","write","edit","glob","grep","list_card_versions","get_card_version","diff_card_versions","read_record_version","websearch","webfetch","skill","list_observed_collections","query_observed_collections"]}],"templates":["classic-typed"]}]}
tools.projector-presenter-equality = {"gates":["projectLiveToolInvocation","projectToolInvocation"],"names":["activate_card","apply_patch","cancel_card","checkpoint_source","code_quality_javascript_eslint","code_quality_python_ruff","code_quality_typescript_eslint","create_card","delete_card","diff_card_versions","edit","edit_card","emit_result","get_card","get_card_version","get_status","get_tree","glob","grep","kill_process","list_agent_sessions","list_card_versions","list_cards","list_observed_collections","list_processes_tool","mcp_catalog_refresh","mcp_server_control","mcp_server_register","mcp_server_replace","mcp_server_set_scope","mcp_server_unregister","mcp_servers","mcp_tool_call","mcp_tools","navigate_back","navigate_workspace","pause_runtime","query_observed_collections","queue_notification","read","read_agent_session","read_control_actions","read_record_version","read_runtime_errors","read_runtime_events","reconfigure","reopen_card","resolve_workspace_url","restart_child_conversation","restart_server","resume_runtime","run_command","show_config","skill","start_project","stop_project","view_image","wait_process","webfetch","websearch","write"],"sources":["KNOWN_TOOL_INVOCATION_NAMES","TOOL_PRESENTERS","shipped-role-union-plus-terminal-and-optional-mcp-and-quality"]}
tools.exclusive-identities = {"analystPresenterOnly":["delete_card","navigate_back","navigate_workspace","pause_runtime","read_control_actions","reconfigure","restart_server","resume_runtime","show_config","start_project","stop_project"],"plannerOnly":[]}
```
<!-- saivage:value-contract:tool-identities:end -->

Presentation uses one immutable descriptor record, `TOOL_PRESENTERS` in
`web/src/utils/tool-presenters/presenters.ts`, read through `getToolPresenter` by the
`present.ts` projection; `web/src/utils/tool-presenters/index.ts` re-exports the
`presentToolCall`/`presentToolResult` entry points. Descriptors supply actions,
typed targets, domain facts and semantic sections. `present.ts` checks the
`ToolResultSchema` envelope and combines settlement, domain outcome and restart
requirements, giving uncertainty precedence over failure. It keeps errors,
guidance and ordered content blocks separate.

`buildToolDisplay` in `web/src/utils/tool-friendly.ts` combines the timeline
row's available halves. It keeps `InlinePart[]` targets separate from status
and can label a requested card with its verified recorded summary title without
changing the ID. `ConversationTimeline.vue` uses the same `ToolChip.vue` in
Cockpit, Analyst Chat and System. The chip renders the disclosure, optional
target and outcome as siblings, with anchored halves and safe originals inside
the expanded detail. `InlineParts.vue` routes resource links; `AppShell.vue`
reveals Workspace on narrow-screen same-tab activation from the Analyst pane.

`read_agent_session` has a dedicated Result projection in the descriptor
record for its four returned sections (`messages`, `context`, `diagnostics`, `message`);
generic observation rendering no longer carries its branch. Null result is
No result recorded; unknown shape is unavailable, not alternate normalized success.
Retained `reorder_child` calls and results have no current descriptor; they use
the ordinary opaque-tool presentation after outbound safety projection, not a
legacy executable binding.
Domain refusal/partial effects remain distinct from envelope success. Image actions
use typed occurrences even without optional workspace metadata. Presentation policy
cannot replace bound tools/generated result authority.

`SkillCatalog` reads the exact optional index and one selected file on explicit use,
validates complete current input and filters exact configured agent names/order.
The [optional Analyst recovery recipe](../guides/configuration.md#optional-analyst-recovery-skill)
uses explicit operator provisioning, not a new installation component.
Only index ENOENT is empty; invalid selected files fail. `skills:true` plus selected
skill tool is necessary. No role-name inference, auto-injection or compatibility
payload: successful list/load retains the complete generic result envelope and
failure uses the same generic error path.

### Config schema

Each row is one reachable fixed-field object occurrence rooted at source
`saivageConfigSchema`. Record values use `.entry`; reused/optional/nullable schemas
retain every occurrence. Source optional `card_types` differs from required effective
map. These are field inventories, not defaults or permission grants.

<!-- saivage:config-schema:start -->
| Section | Fields | Source |
|---|---|---|
| `top-level` | `agents,analyst_agent,card_types,compaction,git_workflow,mcpServers,models,oversight,providers,server` | `src/schemas/saivage-config.ts:632` |
| `agents.entry` | `capabilities,model_route,project_descendant_delivery,prompt,quality_tools,session,skills` | `src/schemas/saivage-config.ts:543` |
| `git_workflow.variant1` | `enabled,format_version` | `src/schemas/saivage-config.ts:254` |
| `git_workflow.variant2` | `correction,delivery_branch,enabled,excluded_paths,format_version,integration,preservation,private_ref_namespace,review_bindings,source_roots` | `src/schemas/saivage-config.ts:256` |
| `git_workflow.variant2.preservation` | `interrupted_rebase,source_checkpoint` | `src/schemas/saivage-config.ts:271` |
| `git_workflow.variant2.correction` | `agent,correction_prompt,prompt` | `src/schemas/saivage-config.ts:277` |
| `git_workflow.variant2.correction.prompt` | `compactable,reference` | `src/schemas/saivage-config.ts:211` |
| `git_workflow.variant2.correction.correction_prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `git_workflow.variant2.review_bindings.entry` | `approved_outcome,node` | `src/schemas/saivage-config.ts:286` |
| `agents.entry.prompt` | `compactable,reference` | `src/schemas/saivage-config.ts:211` |
| `models` | `equivalents,failover,profiles,routes` | `src/schemas/saivage-config.ts:43` |
| `models.routes.entry` | `candidates,max_tokens,profile,reasoning_effort,temperature` | `src/schemas/saivage-config.ts:27` |
| `models.profiles.entry` | `allowed,preferred` | `src/schemas/saivage-config.ts:13` |
| `providers.entry` | `accounts,apiKey,authProfile,baseUrl,capabilities,modelCapabilities,models,priority` | `src/schemas/saivage-config.ts:84` |
| `providers.entry.capabilities` | `contextWindowTokens,exclusiveToolChoiceSupport,imageInput,maxOutputTokens,quirks,responsesReasoning,toolsMode,transportProtocol` | `src/schemas/saivage-config.ts:53` |
| `providers.entry.capabilities.responsesReasoning` | `effort` | `src/schemas/saivage-config.ts:61` |
| `providers.entry.modelCapabilities.entry` | `contextWindowTokens,exclusiveToolChoiceSupport,imageInput,maxOutputTokens,quirks,responsesReasoning,toolsMode,transportProtocol` | `src/schemas/saivage-config.ts:53` |
| `providers.entry.modelCapabilities.entry.responsesReasoning` | `effort` | `src/schemas/saivage-config.ts:61` |
| `providers.entry.accounts.entry` | `apiKey,authProfile,baseUrl,capabilities,models,priority` | `src/schemas/saivage-config.ts:72` |
| `providers.entry.accounts.entry.capabilities` | `contextWindowTokens,exclusiveToolChoiceSupport,imageInput,maxOutputTokens,quirks,responsesReasoning,toolsMode,transportProtocol` | `src/schemas/saivage-config.ts:53` |
| `providers.entry.accounts.entry.capabilities.responsesReasoning` | `effort` | `src/schemas/saivage-config.ts:61` |
| `server` | `host,port` | `src/schemas/saivage-config.ts:98` |
| `compaction` | `context_utilization_fraction,enabled,snap,summarizer_candidate,tail_fraction,trigger_fraction` | `src/schemas/saivage-config.ts:113` |
| `compaction.summarizer_candidate` | `account,model,provider` | `src/schemas/saivage-config.ts:105` |
| `oversight` | `agent,enabled,interval_seconds` | `src/schemas/saivage-config.ts:127` |
| `card_types.entry` | `permitted_child_types,records,workflow` | `src/schemas/saivage-config.ts:499` |
| `card_types.entry.records.entry` | `bootstrap,format,initialization,schema` | `src/schemas/saivage-config.ts:482` |
| `card_types.entry.records.entry.initialization` | `format_version,template` | `src/schemas/saivage-config.ts:488` |
| `card_types.entry.workflow` | `after_activation_commit,entries,format_version,nodes,notification_recipient` | `src/schemas/saivage-config.ts:456` |
| `card_types.entry.workflow.after_activation_commit` | `execution,statuses` | `src/schemas/saivage-config.ts:460` |
| `card_types.entry.workflow.after_activation_commit.execution` | `action,config,contract_version,inputs,kind` | `src/schemas/saivage-config.ts:371` |
| `card_types.entry.workflow.after_activation_commit.execution.inputs.entry.variant1` | `literal` | `src/schemas/saivage-config.ts:352` |
| `card_types.entry.workflow.after_activation_commit.execution.inputs.entry.variant2` | `source` | `src/schemas/saivage-config.ts:356` |
| `card_types.entry.workflow.entries` | `BACKLOG,BLOCKED,CHANGED,STOPPED` | `src/schemas/saivage-config.ts:471` |
| `card_types.entry.workflow.entries.BACKLOG` | `node,prompt` | `src/schemas/saivage-config.ts:229` |
| `card_types.entry.workflow.entries.BACKLOG.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.entries.CHANGED` | `node,prompt` | `src/schemas/saivage-config.ts:229` |
| `card_types.entry.workflow.entries.CHANGED.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.entries.BLOCKED` | `node,prompt` | `src/schemas/saivage-config.ts:229` |
| `card_types.entry.workflow.entries.BLOCKED.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.entries.STOPPED` | `node,prompt` | `src/schemas/saivage-config.ts:324` |
| `card_types.entry.workflow.entries.STOPPED.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry` | `descendant_context,edges,execution,initialize_records,record_prompts,records,output_record` | `src/schemas/saivage-config.ts:421` |
| `card_types.entry.workflow.nodes.entry.execution.variant1` | `agent,correction_prompt,data_inputs,inputs,kind,prompt` | `src/schemas/saivage-config.ts:380` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.prompt` | `compactable,reference` | `src/schemas/saivage-config.ts:211` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.correction_prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant1` | `enum,type` | `src/schemas/saivage-config.ts:360` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant2` | `max,min,type` | `src/schemas/saivage-config.ts:362` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant3` | `type` | `src/schemas/saivage-config.ts:368` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.data_inputs.entry.variant4` | `type` | `src/schemas/saivage-config.ts:369` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.inputs.entry.variant1` | `literal` | `src/schemas/saivage-config.ts:352` |
| `card_types.entry.workflow.nodes.entry.execution.variant1.inputs.entry.variant2` | `source` | `src/schemas/saivage-config.ts:356` |
| `card_types.entry.workflow.nodes.entry.execution.variant2` | `action,config,contract_version,inputs,kind` | `src/schemas/saivage-config.ts:371` |
| `card_types.entry.workflow.nodes.entry.execution.variant2.inputs.entry.variant1` | `literal` | `src/schemas/saivage-config.ts:352` |
| `card_types.entry.workflow.nodes.entry.execution.variant2.inputs.entry.variant2` | `source` | `src/schemas/saivage-config.ts:356` |
| `card_types.entry.workflow.nodes.entry.record_prompts.item` | `presence,prompt,record,selection` | `src/schemas/saivage-config.ts:432` |
| `card_types.entry.workflow.nodes.entry.record_prompts.item.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.records.entry` | `gate,mode` | `src/schemas/saivage-config.ts:445` |
| `card_types.entry.workflow.nodes.entry.descendant_context` | `records,require_unchanged_until_accept` | `src/schemas/saivage-config.ts:450` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1` | `inputs,pending_notifications,prompt,target` | `src/schemas/saivage-config.ts:390` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.target.variant1` | `node` | `src/schemas/saivage-config.ts:335` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.target.variant2` | `export_records,promote,terminal` | `src/schemas/saivage-config.ts:337` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.target.variant2.promote.variant2` | `latest_node` | `src/schemas/saivage-config.ts:332` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.pending_notifications` | `node,prompt` | `src/schemas/saivage-config.ts:344` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.pending_notifications.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant1.inputs.entry` | `output` | `src/schemas/saivage-config.ts:358` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2` | `cases,otherwise` | `src/schemas/saivage-config.ts:401` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item` | `id,inputs,pending_notifications,prompt,target,when` | `src/schemas/saivage-config.ts:404` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.target.variant1` | `node` | `src/schemas/saivage-config.ts:335` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.target.variant2` | `export_records,promote,terminal` | `src/schemas/saivage-config.ts:337` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.target.variant2.promote.variant2` | `latest_node` | `src/schemas/saivage-config.ts:332` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.pending_notifications` | `node,prompt` | `src/schemas/saivage-config.ts:344` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.pending_notifications.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.inputs.entry` | `output` | `src/schemas/saivage-config.ts:358` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.cases.item.when` | `field,op,value` | `src/schemas/saivage-config.ts:407` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise` | `inputs,pending_notifications,prompt,target` | `src/schemas/saivage-config.ts:390` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.target.variant1` | `node` | `src/schemas/saivage-config.ts:335` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.target.variant2` | `export_records,promote,terminal` | `src/schemas/saivage-config.ts:337` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.target.variant2.promote.variant2` | `latest_node` | `src/schemas/saivage-config.ts:332` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.pending_notifications` | `node,prompt` | `src/schemas/saivage-config.ts:344` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.pending_notifications.prompt` | `compactable,compaction_key,reference` | `src/schemas/saivage-config.ts:214` |
| `card_types.entry.workflow.nodes.entry.edges.entry.variant2.otherwise.inputs.entry` | `output` | `src/schemas/saivage-config.ts:358` |
| `mcpServers.entry.variant1` | `args,autostart,command,disabled,env,format_version,policy,transport` | `src/schemas/saivage-config.ts:202` |
| `mcpServers.entry.variant1.policy` | `controllerCardId,exposure` | `src/schemas/saivage-config.ts:188` |
| `mcpServers.entry.variant2` | `autostart,disabled,format_version,policy,transport,url` | `src/schemas/saivage-config.ts:203` |
| `mcpServers.entry.variant2.policy` | `controllerCardId,exposure` | `src/schemas/saivage-config.ts:188` |
<!-- saivage:config-schema:end -->
