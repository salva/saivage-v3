# Configuration field reference

For a first project, follow the [trial](../guides/getting-started.md) and
[choose a profile](../guides/configuration.md#choose-a-fresh-profile) before init.
For an existing project, check [which input the command selects](#command-specific-input-selection)
and [state adoption](../runbook/state-adoption.md) before changing it.
Jump to [YAML fields](#yaml-keys), [providers](#providers-and-accounts),
[agents](#agents) or [workflows](#workflow-object).

This is the current source contract, not a supported-version matrix. Objects
are strict: unknown keys are rejected. “Required” means no source-schema
default; bundled template values are listed separately from defaults.

Init provisioning uses the same field validators as native `git_workflow` for
delivery branch, private namespace, source roots and exclusions. Its four
`--git-*` options are singleton/all-or-none; JSON path arrays preserve their exact
order and entries. No implicit source/exclusion/branch value is supplied. Existing
configurations are preserved, and supplied values must match their selected policy
exactly. The `classic-git` registry entry has a provision-required builder, not a
default effective config. Compilation selects its standalone prompt root, including
the real Executor correction participant on every type. Selected role overrides
must retain the `native-source` (card) or `native-global` capability include.

Registered profiles are `classic`, `classic-typed` (default), `paad-typed`,
`classic-git`, `newloop`, `newloop2` and `lean`. `paad-typed` and `newloop` share the
frozen `CLASSIC_TYPED_BASE_CONFIG` and select independent prompt closures with
their own adapted guidance. The default `classic-typed` uses the same typed
workflow declarations but adds the three `resolve_workspace_url` grants and
selects on-demand project descendant delivery for `reviewer` independently;
cross-profile byte or path equality is not required. Newloop applies critical intent examination, progressive
planning and evidence-grounded quality assessment to code or other assets, not a
new workflow format or enforced quality guarantee. All except provision-required
`classic-git` remain native-Git OFF. See [fresh selection](../guides/configuration.md#choose-a-fresh-profile)
and [newloop's instruction policy](../architecture/prompts.md#optional-newloop-guidance).

`saivage init --profile lean` selects a fresh OFF configuration with seven
agents on five routes. Analyst and Oversight remain global. Each project and
goal has four card sessions; each leaf has only `executor`. The four planning
agents have these exact `write`/`edit` record scopes:

| Agent | `model_route` | Self | Immediate children |
| --- | --- | --- | --- |
| `planner` | `planner` | `plan.md` | — |
| `design-reviewer` | `reviewer` | `design-review.md` | — |
| `manager` | `planner` | `status.md` | `brief.md` |
| `reviewer` | `reviewer` | `review.md` | — |

All four can inspect records and workspace files but cannot write workspace
files, save fetches, run commands or call MCP. Both reviewers have image and
skill access. Only Manager among them receives notifications, creates on self
and edits, cancels, activates or reopens immediate children. See the
[Lean graph](../spec/system-specification.md#lean-design-and-delivery).

Select `newloop2` with `saivage init --profile newloop2` when the target config is
absent. It materializes an independent nine-type declaration and physical prompt
closure with existing shared capabilities and routes. Native Git remains OFF;
`newloop2` does not take native Git provisioning options. The `goal` graph adds
a return from debt review to delivery for outstanding incorporation; `project`
has no such return and reconciles the whole objective. See the
[exact graph/record contract](../spec/system-specification.md#newloop2-explicit-review-loop).
An installed `newloop2` marker alone does not establish that the selected graph
contains this edge or that the effective prompts describe the same workflow.

Config-absent init copies missing selected prompt files, writes the marker and
publishes complete YAML last. Existing prompt destinations are skipped even
when YAML is absent.
Existing-config init preserves all three; omitted `--profile` preserves selection,
while an explicit profile must match retained template metadata. Init is not a
profile switch. Later instruction adoption follows the existing
[stopped reconciliation procedure](../runbook/state-adoption.md#selected-configuration-and-prompts),
not a new migration path.

## Native Git policy declarations

The strict source/effective `git_workflow` input has initial `format_version: 1`.
Absence is OFF; explicit OFF is exactly `{format_version: 1, enabled: false}`.
ON requires all of:

- `delivery_branch`: literal attached branch name, not an OID, revision expression
  or full `refs/heads/` ref;
- `private_ref_namespace`: explicit namespace beneath `refs/saivage/`;
- nonempty, duplicate-free `source_roots` and `excluded_paths`: literal relative
  paths (`.` denotes the project root), not globs or URLs; exclusions include
  `.git` and `.saivage`;
- `integration: squash` and
  `preservation: {source_checkpoint: eligible-worktree, interrupted_rebase: preserve-source-before-abort}`;
- `correction: {agent, prompt, correction_prompt}`: an actual card Executor
  participant without child authority, with command/write tools and diagnostic
  `git-correction.md` permission; task and result-correction prompts use the existing
   static and durable declarations respectively. Unlike card workflow keys,
   `git_workflow.correction.correction_prompt.compaction_key` undergoes
   [environment expansion](#owners-and-selected-input). Use a stable nonsecret
   string without substitutions and only with `compactable: false`;
- `review_bindings`: every configured card type explicitly maps to
  `{node, approved_outcome}` or null for a type without review. Bound review uses
  unchanged descendant context and routes approval to DONE or root completion
  assessment. Every participating type declares nonbootstrap `git-correction.md`.

Compilation freezes a detached policy and rejects authored correction-node
collisions/references, postcommit hooks and unsupported selected global writer
surfaces. Public effective configuration exposes only version/enabled, not source
paths, refs or correction provisioning. This validation is **not** native repository
qualification, identity-scoped ref allocation, commissioning or source adoption.

The opt-in classic-git profile supports ON with explicit provisioning and fresh
lifecycle-owned commissioning. Existing profiles remain OFF; there is no startup
toggle or retained-state adoption. Do not add these declarations to a running
project or interpret schema acceptance as successful repository commissioning.

The dependent native domain foundation currently qualifies an ordinary real-index
checkout, checkpoints eligible final worktree bytes through that real index, and
performs protected switches to an exact existing branch/tip. The initializer owns
fresh commissioning; CardService publishes source facts. Checkpoint normalization discards the prior staging split;
tracked/new/deleted files, executable bits and symlinks are source, while excluded
or nonignored out-of-scope dirt refuses before checkpoint. Sparse/split indexes,
submodules, filesystem-monitor hooks and non-round-tripping attributes are not
supported. Source names must be UTF-8; native command output is bounded to 8 MiB.
Git hooks are not disabled. Timeout, incomplete capture or unexpected mutation
failure contains the attempt without retry or inferred source publication.
Supervisor owns runtime native lifecycle, acceptance and source-fact publication;
fresh commissioning belongs to the lifecycle-held initializer, not the first Run.
Native entry derives `refs/heads/saivage/<commissioned-namespace-suffix>/<card-id>`
and creates that exact branch only when absent. Retained originals use the distinct
`refs/saivage/<suffix>/retained/<card-id>/<invocation-uuid>` namespace, create-only.
Reentry replays explicit old B..C onto the exact current parent; after a previous
delivery the delivered child endpoint replaces B as the replay boundary. Empty
and reapplied owned commits are retained. An identified untouched native conflict
is aborted and verified back at clean C before returning a correction task; hook
or custom-driver involvement prevents that automatic-abort certification.
Candidate preparation returns post-checkpoint source observations, not approval.
Correction verification requires exact task/retained-original/parent identities,
clean source and linear parent ancestry; it cannot prove semantic completeness.
Only CardService publishes returned source facts. Native delivery requires the exact clean
accepted child and parent tuple and materializes a squash in the **real parent
index**. It commits only that staged accepted tree, not later worktree dirt; an
unchanged tree makes no empty commit. Ordinary failure return checkpoints eligible
source privately and switches back without merging it.

ON global source writes use final synchronous stopped/clean delivery admission,
including delayed Webfetch saves and resolved aliases; OFF retains ordinary
mid-run behavior. Records and permitted non-source files are unaffected. Global
command-backed quality, arbitrary commands and unknown MCP writers are rejected
from actual provider bindings, not silently removed. Wait/kill process controls
and read-only MCP discovery remain available, but no unknown writer can start.
The MCP manager retains the startup mode across later configuration reads and
rejects dynamic registration/replacement, start/restart, catalog refresh/invocation
and enabled persisted reconciliation before connection or publication effects.
This is not permission to edit policy on a commissioned project or adopt dirt.

Interrupted correction preservation has two independent owner calls, each using
sequential direct managed Git commands rather than a subprocess coordinator.
`captureRebase` leaves the actual rebase/index untouched, selects final eligible
bytes/deletions/modes/symlinks through a fresh command-work index, and retains a
native snapshot separately from original B..C. Its result names both the original
task and partial snapshot plus the selected work artifact. Only **successful caller
source-fact publication and continuing settlement authority** permit a separate
`restoreRebaseAndReturn` invocation. That invocation rechecks exact task/snapshot
and actual source with a fresh index, then aborts the identified rebase, restores
the snapshot through native real-index/worktree restore, checkpoints it privately
and returns to the unchanged parent. It never uses the first temporary index as
authority or runs across a publication frontier. Source mismatch refuses before
abort; later failure contains without retry or manual file cleanup.

A partial c1 snapshot may omit original c2. The original endpoint/ref and correction
task remain retained: the snapshot is neither a new replay endpoint nor proof of
semantic completeness. A later correction must reconstruct original work and useful
resolutions while preserving parent-only work. Captures and returns consume only
their exact identified task/native rebase; foreign or unexplained progress refuses.
These steps use the native lifecycle owner and execution evidence. Fresh init
commissions the root before publishing its initial head; retained state is never
implicitly adopted. `checkpoint_source` is selected only for the bundle's Executor:
an empty-argument private checkpoint, not delivery, review approval or a repair API.

## Quality actions

### Optional tool binding input

The source/effective agent input accepts optional `quality_tools` with explicit
`format_version: 1`. It requires at least one of `code_quality_javascript_eslint`,
`code_quality_typescript_eslint`, `code_quality_python_ruff`, whose values use the
same strict action configs described below. Each binding requires that exact tool
name in `agents.<name>.capabilities.grants[].tools`, and each selected quality
tool requires its matching binding in the same agent's `quality_tools`.
Unknown entries/versions fail. Omission configures and grants nothing. Outbound
effective configuration omits the entire provisioning section, including paths and
scope, while ordinary selected tool names remain visible.

Selected tools accept strict empty `{}` requests. They use only the configured
policy agent's frozen bindings; requests cannot supply paths, executable/module
names, operation IDs, scope, arguments or an output record. Card/global/internal
Analyst and external Analyst calls use the same compiled operation and interpreter.
External calls retain authentication and the configured Analyst/tool-subset policy;
credential attribution does not select a different agent. Tool calls produce work
evidence only, never a card execution entry or accepted action-output record.
Action and tool configuration are alternatives, not a requirement to run both.
The existing Oversight allowed-tool restriction is unchanged; this integration
does not grant it command-capable quality tools.

Explicit contract1 operations are `code-quality.javascript.eslint`,
`code-quality.typescript.eslint` and `code-quality.python.ruff`. No default workflow
selects them and no agent tool grant is implied. Use `execution.kind: action`,
`inputs: {}`, and optionally the ordinary `output_record` binding. See exact
[native prerequisites/licenses](./quality-tool-qualification.md).

All three strict configs require `cwd`, `native_config`, nonempty `source_paths`,
`exclusions`, `timeout_ms` (1–600000) and `terminate_grace_ms` (0–10000).
Source/exclusion entries are exact files or directory roots, not globs. Paths are
project-root-relative except executables; `cwd: .` is allowed. Runtime/private
roots, credentials, blocked resolved aliases and containment escapes are refused.
Unsupported/unmatched/ignored scope is incomplete analysis, not clean; explicit
exclusions stay visible. Source traversal never inventories canonical state.
Only actual inputs take the raw-content decision. A supported regular file
selected after exclusions, or an exact native config, typed `tsconfig`,
executable, selected package manifest/entry or hash input, is refused if its
admitted spelling or target is the selected Saivage config or a reserved
publication-shaped file. An actual-input refusal is not a skipped entry or an
optional missing hash input. Directories and exclusion addresses are scopes;
unsupported or unmatched entries retain their normal skipped reasons. This
does not audit imports, plugins or files the native tool might open itself.

JS requires absolute `node_binary` and contained `eslint_module` package directory.
TS additionally requires `typescript_eslint_module`, `typescript_module` package
directories and exact `tsconfig`. Python requires absolute `ruff_binary`. Native
configuration/imports/plugins are operator-authorized code, not request data or a
sandbox. Exact consumed pins are ESLint10.13.0, typescript-eslint/parser8.72.0,
TS5.9.3 and Ruff0.17.2. No PATH discovery, runtime installation or default grants.

Required outcomes: `clean`, `findings`, `analysis_failed`, `timed_out`, `signalled`.
Each exposes `finding_count`, `error_count`, `warning_count`, `analyzed_files`,
`coverage_complete`. Clean/findings lead to ordinary assessment, not automatic
DONE. Cancellation is not an outcome. Warning-only ESLint exit0 can be findings;
empty/incomplete scope, native failure and malformed output cannot be clean.

TS requires each file's effective pinned parser object, explicit single bound
project/tsconfigRootDir, enabled actual pinned typed-rule object through its plugin
alias, and Program/source/checker/maps/config identity observed during traversal.
No projectService, injected programs or syntax-only fallback. Missing/suppressed
observation or mixed typed/untyped scope fails. Inline suppressions remain disclosed
policy; lint is not `tsc` or complete correctness.

For Python, compare `skipped` and `coverage` in `metadata.json`. The host
applies `exclusions` before invoking Ruff. Paths skipped by that rule appear in `skipped`
as `excluded`, not in Ruff coverage, and do not by themselves make a nonempty
analysis incomplete. Other host skips do. For each file sent to Ruff:

- If `--show-files` exits nonzero, every file gets `parse-or-execution-failed`.
  The JSON check does not run.
- A successful, validated file list gives `ignored` to each file it omits,
  even if the list is empty. Selection alone earns no coverage.
- A valid JSON check without syntax failures gives `analyzed` to the selected
  files. A failed or unusable check result gives all selected files
  `parse-or-execution-failed`; omitted files stay `ignored`.

For example, if Ruff ignores one file and validly checks the other, `analyzed_files`
is 1 and any findings remain available, but `coverage_complete` is false and the
outcome is `analysis_failed`. Discovery and checking are separate observations;
sources can change between them.

One managed helper owns metadata/analyzer children. Node compile cache is disabled;
ESLint uses fix:false/cache:false and an invocation-owned unused cache location;
Ruff forces no-fix/no-fix-only/no-cache/force-exclude. Host publication selects exact
UUID work artifacts `request.json`, `native.json`, `findings.json`, `metadata.json`,
`report.md`. Native and normalized findings retain full supported detail. Bounded
reports disclose omitted counts and full mutable artifact references, never a
lossless/native-output or product-acceptance claim. Limits are2000 selected files,
10000 visited source entries,16MiB complete helper transport,32MiB per complete
artifact and48000-byte report display. Full-resource overflow fails, not truncates.
Observed Git HEAD/dirty status, config/tsconfig/root lock hashes and scope metadata
do not freeze inputs or certify native-config dependency closure. Non-Git is valid.

## Optional observed source inputs

`src/retrieval/collection-definitions.ts` owns two separate strict JSON contracts.
Logical `.saivage/config/observed-collections.json` retains `format_version: 1`,
type `observed-collections`, and `collections` (0–32 entries).
Each has unique name `[a-z][a-z0-9-]{0,63}`, purpose
(1–1024 UTF-8 bytes), kind `documentation|code`, project-relative directory
(1–512 bytes), include (1–64 patterns) and exclude (0–64 patterns). Skills are
documentation. Literal components allow letters, digits, underscore, dot, space
and `@+,-`; patterns also allow component `*` and whole-component `**`. Empty,
dot/parent components, absolute roots, negation and regex syntax are rejected;
directory `.` denotes project root. Patterns are case-sensitive; exclusions win.
Absent definitions disable retrieval; malformed present inputs fail their consumer.
No hot reload. Reset preserves these operator inputs.

Private `.saivage/config/observed-collections-native.json` has `format_version: 2`,
type `xerj-observed-deployment`, endpoint `http://127.0.0.1:<port>`,
native `{executable,release,source}`, model `{revision,directory,mode,dimensions,files}`
and roots `[{directory,prefix}]`.

| Required native field | Value |
| --- | --- |
| `executable` | Absolute path without ASCII control characters or DEL. Prepare records the exact canonical path after resolution and checks for an executable regular file. |
| `release` | Actual release label matching `[A-Za-z0-9][A-Za-z0-9.+-]{0,63}`, or `null` if unavailable. |
| `source` | Full lowercase commit matching `[a-f0-9]{40}`, or `null` if unavailable. |

At least one provenance value must be non-null; record both when known. These
fields describe the selected build, not verified executable bytes. The old
`sha256` field is rejected; the pinned model revision, file hashes, `neural`
mode and 384 dimensions are unchanged. Prepare checks the model files.

Roots are unique canonical project-relative identities with unique prefixes
`sv-v2-` followed by 32 lowercase hex digits. The generated instance stem is
`saivage-xerj-v2-` followed by 16 lowercase hex digits. The project, canonical
executable path, provenance pair, model revision and hashes, and ingestion
policy select the stem; each root also contributes its directory to its prefix.
Logical view edits do not rotate these selections for the same roots and other
inputs. Identical path and provenance do not distinguish different executable
bytes. A different build requires a new bundle and fresh native data base.

There are no concrete destinations, mapping/copy-pipeline schema, token, progress
or capability cache. Unsupported versions and unknown fields fail; no v1 private
reader or normalization is provided. Descriptor and fixed
`.saivage/config/xerj.key` are refused by Files, including resolved aliases
before body reads. The raw key allows nonblank opaque
text≤4096 UTF-8 bytes total, one optional final newline, no embedded whitespace/
controls. Failures do not expose content; rotation requires adoption/client restart.

See [prepare/adopt](../runbook/observed-collections.md) for build selection,
external qualification, CLI, generated units and uneven native embedding limits.

## Owners and selected input

| Concern | Actual owner |
| --- | --- |
| YAML shape and defaults | [`saivageConfigSchema`](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/saivage-config.ts) |
| Selected file, decode, effective type map and publication | [`ResolvedConfigAuthority`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/resolved-config-authority.ts) |
| Supported Analyst `reconfigure` inputs | [`reconfigureParamsSchema` and `ReconfigureParams`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/reconfigure-contract.ts) |
| Environment expansion/exceptions | [`interpolateValue`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/env-interpolation.ts) |
| Cross-field semantics, prompts, graph, tool scope | [`compileProjectWorkflows`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/card-process/card-process-config.ts) |
| Candidate capabilities/model resolution | [`Provider`](https://github.com/salva/saivage-v3/blob/HEAD/src/agents/provider.ts), [capability merge](https://github.com/salva/saivage-v3/blob/HEAD/src/agents/provider-capabilities.ts) |
| Live model/tool capacity binding | `bindRuntimeWorkflows` in the workflow compiler |
| Startup selection | [`parseCommand`](https://github.com/salva/saivage-v3/blob/HEAD/src/cli.ts) parses CLI inputs. [`startApp`](https://github.com/salva/saivage-v3/blob/HEAD/src/boot/app.ts) calls [`resolveStartupProjectRoot`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/environment.ts) before locking, then passes that root to [`loadEnvironment`](https://github.com/salva/saivage-v3/blob/HEAD/src/config/environment.ts) under the lock. See also [Analyst startup](https://github.com/salva/saivage-v3/blob/HEAD/src/config/analyst-mode.ts). |

Default path is `<project>/.saivage/saivage.yaml`. Ordinary string values expand
`${ENV_VAR}` from the captured startup environment. Missing variables substitute
empty strings and, after successful loading, produce advisory warnings without
environment values. Keys are not expansion hosts. Record initializer `template` and
action execution `config`/`inputs` remain literal. Under `card_types.*.workflow`,
`compaction_key` stays literal for lifecycle entries, node corrections, record
prompts, direct and conditional edges and their pending-notification alternatives.
Prompt references still expand normally. Dynamic MCP connection values
are also literal, independently of YAML.

Interpolation precedes schema validation. In the separate
`git_workflow.correction.correction_prompt.compaction_key`, quoting `${NAME}`
does not prevent substitution. A different environment can change the key;
a missing variable leaves an empty substitution and a wholly empty key fails.

After source schema decoding, an omitted `card_types` gets the complete classic-typed
map; the effective schema and workflow compiler then validate it. There is no
partial-map merge. Reconfigure publishes validated next-start YAML and reports
restart required; it does not hot-load workflows/prompts. Hand-authored inputs relying
on omission or bundled prompt fallback can resolve differently or fail under a new
release; this does not establish safe adoption of retained state.

### Command-specific input selection

| Command | Project root | YAML / control authority |
| --- | --- | --- |
| `start` | `--project-root` → `SAIVAGE_PROJECT_ROOT` → cwd, canonicalized before locking | `--config` → `SAIVAGE_CONFIG` → `<resolved-project-root>/.saivage/saivage.yaml`. Explicit relative paths resolve from cwd, not the selected root. An explicit path does not change the root. |
| `init`, `reset`, `repair` | Exact cwd, canonicalized; no ancestor search | That root's `.saivage/saivage.yaml`, with the invoking process's interpolation environment; Start root/config selectors do not apply |
| `status`, `pause`, `resume`, `stop`, `restart_server` | Nearest ancestor of cwd, including cwd, containing `.saivage/saivage.yaml` (`findProjectRoot`) | Only the selected project's verified live lock endpoint/auth; never endpoint rediscovery from YAML, flags, environment or defaults |
| `gc-work` | Same ancestor search, canonicalized | Live: published endpoint/auth only, without `--list-files`. Missing lock only: interactive offline exclusion and that root's canonical YAML with process interpolation environment |

Offline commands do not accept `--project-root` or `--config`. Init alone may
materialize an absent canonical YAML from its selected profile. Identical YAML text
does not establish identical effective inputs when interpolation environments or
prompt closure differ. Before consequential retained-input operations, follow the
[offline input gate](../runbook/state-adoption.md#offline-command-inputs).
Control commands retain their [five-way ownership outcomes](../runbook/runtime-control.md#five-ownership-outcomes),
not offline runtime-state access.

## Top-level YAML

### Explicit work GC inputs

`saivage gc-work [--before <timestamp>] [--min-file-bytes <bytes>] [--target-bytes <bytes>] [--dry-run | --delete] [--list-files]`
has no YAML settings, duration knob, scheduler or startup/environment aliases for its filters.
Default and explicit dry-run select mode `dry_run`; `--delete` selects `delete`.
`--list-files` takes no value, works with either dry-run form and all three filters,
and refuses a verified live owner before HTTP delegation. Combining `--delete`
with `--dry-run` or `--list-files` is rejected before delegation. Listing is a CLI
output option, not an API input. The strict
`POST /api/runtime/gc-work` body requires `mode` and accepts only three optional
fields, independently or in combination:

- `before` (`--before`) is an RFC3339 timestamp with an explicit zone; a file's
  mtime must be strictly earlier.
- `min_file_bytes` (`--min-file-bytes`) sets the inclusive minimum logical size
  of each otherwise eligible file.
- `target_bytes` (`--target-bytes`) sets a best-effort target for accounted
  logical bytes remaining.

The two byte fields accept JSON integers from `0` through
`Number.MAX_SAFE_INTEGER` (`9007199254740991`), inclusive, with no coercion.
Both CLI byte options require unsigned decimal digits: no signs, separators,
units, fractional or exponential notation, or leading zeroes except for `0`.
The CLI rejects duplicate options; the API rejects unknown body keys.
Operator-session authentication applies;
CLI bearer delegation uses `SAIVAGE_API_TOKEN` only when the live lock publishes
bearer mode. Dead/unverifiable owners or live null endpoints refuse without
fallback. Only a missing lock permits the interactive bound-lock offline procedure;
it uses current resolved workflows/prompt closure without init or source commissioning.
GC POST response waits have no elapsed deadline; connection establishment remains finite.
POST HTTP 200 uses only `application/x-ndjson`: optional strict progress frames
`{type:'progress',progress:...}`, then one final `{type:'result',response:...}`
and EOF, each newline-terminated frame at most 16 KiB. The stream is no-store and
nosniff. Complete terminal-plus-EOF is required; pre-admission 400/401/409 and
ordinary pre-stream 500 remain JSON. Matching clients/server must ship together.
CLI progress and offline disclosures/prompt use stderr. Normally stdout is one
final response JSON line after settlement and, offline, lock release. For
[`--list-files`](../runbook/work-gc.md#list-selected-files-offline), stdout instead
contains only completed selection paths relative to `.saivage/work`, escaped,
LF-terminated and in selection order (empty for zero). Delivery follows successful
release and prompt/signal cleanup. Final response JSON is best effort on stderr,
for completion only after checked stdout delivery. Incomplete delivery exits
unsuccessfully without completion JSON and may leave a prefix. SIGINT/SIGTERM
cancels the single online request or offline collection cooperatively; during list
delivery it interrupts the process. Dropped progress alone does not suppress
normal final output; incomplete online transport produces no final response and
cannot certify deletion effects. Phases/count limits are in the runbook.

`GET /api/runtime/gc-work/status` (`runtime.gcWorkStatus`) takes no inputs and
needs no new YAML setting, environment variable or CLI flag. It uses the existing
operator bearer header and returns 403 if operator authentication is disabled.
Its no-store JSON response observes only the currently admitted online task;
it does not start GC or replace the initiating POST's terminal response. There
is no offline status endpoint.

Follow the
[preview-first procedure](../runbook/work-gc.md); each delete computes a new selection.
No option widens selection. Preview, offline listing and delete select only files
on reached live cards currently `done` or `cancelled`, including `project`.
Other cards and global work remain in accounted bytes and can leave a target
shortfall. GC consumes only necessary current
retention projections, not a history audit. Advisory references can protect concrete
files or subtrees in a specific card's work area. Global stash and capture URLs
add no advisory mark; global files are excluded regardless. Eligible card files can be
irreversibly deleted. Card horizons and operational, unfinished-execution and
process-owner protections are separate. An unbounded recognized operational
dependency stops GC before selection. Save receipt addresses are independently
advisory: a broken address does not stop GC or cancel another address's
protection, and a file referenced only by a broken address can be lost.
See the procedure for exact rules and loss risks.

### YAML keys

| Key | Required/default | Contents |
| --- | --- | --- |
| `agents` | Required | Map of named declarations; [agents](#agents) |
| `analyst_agent` | Required | Existing global agent name |
| `oversight` | Required | Enabled policy, distinct global agent and interval; [Oversight](#oversight) |
| `models` | Required | Routes plus profile/equivalence/failover expansion |
| `providers` | `{}` | Provider map; empty may parse but cannot supply required runtime candidates |
| `server` | `{port: 8080, host: '0.0.0.0'}` | Bind defaults, overridable by startup inputs |
| `compaction` | Required | Enabled literal true, fractions and fixed summarizer |
| `card_types` | Optional in source | Omission selects complete classic-typed types; required in effective config |
| `mcpServers` | Optional | Outbound server entries; not inbound Analyst settings |

No top-level legacy role-model keys, `analyst_mode`, token field, absolute context
budget or arbitrary plugin-install declaration exists.

### Identifier vocabulary

Agent, card-type, route/profile, prompt reference and compiled node identifiers
start with a lowercase letter, then up to63 lowercase letters/digits/hyphens.
Outcome IDs additionally allow underscore. Tool names use lowercase letters/digits/
underscore, letter first,≤64. Record names are a letter-led lowercase
letters/digits/hyphens stem≤64 followed by `.md`, with no directories.
Record capability `patterns` allow `*` within that stem (including at its start).
Record `schema` labels use the same letter-led stem followed by `.v` and a positive
decimal version. These labels are not runtime migration instructions.

Owners: [agent](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/agent-name.ts), [card type](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/card-type-name.ts),
[record](https://github.com/salva/saivage-v3/blob/HEAD/src/schemas/record-name.ts) and the configuration/compiler schemas.

## Providers and accounts

Path `providers.<provider>`, source `providerEntrySchema`:

| Field | Default/constraint | Meaning |
| --- | --- | --- |
| `priority` | Optional integer; runtime50 | Lower provider priority selected first |
| `models` | Optional string array; runtime empty | Model IDs this provider offers |
| `apiKey` | Optional string in schema | Nonempty effective key required for `openai-responses`; supply privately |
| `baseUrl` | Optional string | Protocol endpoint override, not a universal URL default |
| `authProfile` | Optional string | Stored profile reference; nonempty values rejected by `openai-responses` at either level |
| `capabilities` | Optional object | Provider-level declarations below |
| `modelCapabilities` | Optional map model→capability object | Highest-priority capability overrides |
| `accounts` | Optional map name→account | Explicit candidate credentials/configuration |

Each account accepts only `priority` (integer, runtime100), `apiKey`, `baseUrl`,
`authProfile`, `models` and `capabilities`. Omitted account models inherit provider
model eligibility. Provider must list the model. Eligible explicit accounts are
ordered lower-priority first; when none serves it, the provider's implicit account
can serve it from provider settings. With no explicit accounts the implicit account
is used. Its candidate `account` is `null`; named candidates carry the account name.
Model routes do not select a named account; the fixed summarizer candidate can.

At request setup, not as a startup credential probe, `openai-responses` first
rejects a nonempty account **or provider** `authProfile` (`invalid_account`),
even with a key. Then `account.apiKey ?? provider.apiKey` must be nonempty
(`missing_required_credential` otherwise). An empty account key does not inherit.
Chat and Codex use standard credential resolution instead; Codex OAuth is
not a substitute for a Responses API key. Never disclose credential values.

For example, `gpt-6.3-astra` must appear in the provider's `models` and in
any restricted account list intended to serve it. Excluding it from every
named account still leaves the implicit candidate if the provider lists it.
Conversely, any named account eligible for `gpt-6.2-sol` on `openai` displaces
the implicit Sol candidate required by the bundled summarizer. Capability
filtering does not retry account selection or verify remote access.

### Capability object

All fields are optional **overrides**, not universal service facts:

| Field | Accepted values / constraint | Global resolution default |
| --- | --- | --- |
| `transportProtocol` | `openai-chat-completions`, `openai-responses`, `openai-codex-backend` | `openai-chat-completions` |
| `toolsMode` | `native`, `unsupported` | `native` |
| `imageInput` | Boolean | false |
| `exclusiveToolChoiceSupport` | `native`, `parallel_off`, `unsupported` | `native` |
| `responsesReasoning` | Strict object with optional `effort`: minimal/low/medium/high | Absent |
| `contextWindowTokens` | Positive integer | No global numeric default |
| `maxOutputTokens` | Positive integer | No global numeric default |
| `quirks` | String array | `[]` |

Each capability resolves in order: model override → account → provider → built-in
model/provider → global. Built-in `openai-codex` uses Codex transport, `parallel_off`
and its named quirk; `github-copilot` supplies its auth-profile quirk.

- `gpt-6.3-astra` uses ordinary capability resolution. Without a declaration,
  `imageInput` defaults to `false` even on Responses and Codex. The bundled
  Planner requires tools and exclusive tool choice, not image input.
- Exact IDs `gpt-6.2-sol` and `gpt-6.2-astra` default to `imageInput: true` only
  when the resolved transport is `openai-responses` or `openai-codex-backend`.
  The highest-priority explicit `imageInput` value, `true` or `false`, wins
  independently of which level supplied `transportProtocol`.
- Exact older IDs `gpt-6.1-sol` and `gpt-6-astra` have a built-in `imageInput: true`
  default. On `openai-chat-completions` their `toolsMode` is forced to
  `unsupported`, even if an override says otherwise. That tool restriction does
  not apply to the GPT-6.2 IDs above or to `gpt-6.3-astra`.

Chat never admits image requests, even with `imageInput: true`. Local declarations
do not certify remote behavior or credential validity.

Without a route override, public Responses sends the first defined
`responsesReasoning` object from `modelCapabilities[model]`, account, provider,
then built-in/global defaults as `reasoning`. The whole object wins: `{}` masks
a lower effort and is sent as `{}`. No object means no `reasoning` field.
Chat and Codex ignore this capability. The [GPT-6.2 migration quickstart](https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra.md#migration-quickstart)
recommends `low` when migrating from `minimal`; accepting `minimal` in the
configuration schema does not mean a remote service accepts it.

Use the [coherent provider/routes/summary excerpt](../guides/configuration.md#wire-provider-routes-and-summary)
instead of copying one capability row as a provider recipe. Secret-bearing auth
profiles are separate inputs, not a YAML object to paste into docs or logs.

## Models and route expansion

| Path | Required/default | Constraint |
| --- | --- | --- |
| `models.routes` | Required map | Named route declarations |
| `routes.<name>.candidates` | One of candidates/profile | Nonempty list of nonempty IDs; compiler rejects duplicate route candidates |
| `routes.<name>.profile` | One of candidates/profile | Existing named profile with nonempty resolved model list |
| `routes.<name>.reasoning_effort` | Optional, no default | Direct or profile route: `low`, `medium`, `high`, `xhigh` or `max`; `openai-responses` only |
| `routes.<name>.temperature` | Required | Number0..2 |
| `routes.<name>.max_tokens` | Required | Positive integer; candidate capacity must support request |
| `models.profiles` | `{}` | Name→strict `{preferred, allowed}` |
| `profiles.<name>.preferred` / `.allowed` | Each `[]` | Ordered string lists; compiler checks duplicates for referenced profiles |
| `models.equivalents` | `[]` | Array of model-ID arrays |
| `models.failover` | `{}` | Model→ordered nonempty-string array; compiler rejects unknown/duplicate references |

Expansion takes explicit candidates, or profile preferred then allowed. For each
model: add that model, then other IDs in its first matching equivalence group,
then its configured failover list. Keep the first occurrence of each ID. Each ID
resolves across providers/accounts by their priorities. This is candidate ordering,
not a promise of failover for every failure class; see
[provider failure classification](../spec/system-specification.md#provider-failure-classification-and-transport-completion).
Saivage does not compact merely to fit a small fallback model.

An explicit `reasoning_effort` replaces even an empty capability object with
`reasoning: {effort: <level>}` on every primary attempt. It applies to all agents
sharing the route, not to the fixed summary candidate, which uses its own
defaults even when the tuple matches. Omission restores capability resolution;
`null`, `none` and `minimal` are not route values.

For a participating route with an override, server binding checks the entire
ordered chain after provider membership, account selection and tool, exclusive
choice and image filtering. Eligible named accounts displace the implicit
account. Check effective model and account transport overrides too: even one
`openai-chat-completions` or `openai-codex-backend` alternative fails binding
before capacity exclusions. Saivage neither drops alternatives nor negotiates
a lower level. A successful bind does not establish remote support.

All seven fresh bundles use `planner: { candidates: [gpt-6.3-astra], temperature: 0.7, max_tokens: 4096 }`
for both project and goal. Only Oversight selects `planning` (preferred
`gpt-5.6`). Empty equivalents and failover leave no alternate Planner model.

This **custom profile-route example** instead routes Planner through a profile
and assumes provider declarations for the example IDs:

```yaml
models:
  routes:
    planner: { profile: planning, temperature: 0.7, max_tokens: 4096 }
  profiles:
    planning: { preferred: [large-model], allowed: [other-model] }
  equivalents: []
  failover: {}
```

The configuration guide shows a separate example replacing all five routes
and the fixed summary together.

## Agents

Path `agents.<name>`; fields are required unless marked optional or defaulted:

| Field | Type / constraint |
| --- | --- |
| `prompt` | Static prompt declaration below |
| `capabilities` | Strict `{format_version:3, grants:[...]}`; ordered selected tool grants below |
| `model_route` | Existing route identifier |
| `skills` | Boolean; must equal whether `skill` is selected |
| `session` | `global` or `card` |
| `project_descendant_delivery` | Optional, `card` sessions only. The only accepted value is `on_demand`; omit for the detailed inventory. |
| `quality_tools` | Optional versioned operator bindings; must match selected quality tools |

The setting follows the selected agent, including in custom configurations.
It affects only `project` nodes with `descendant_context`. Among shipped
profiles `classic-typed` and `lean` select it for `reviewer` at `project.review`. Neither
omitting `card_types` nor selecting a particular prompt or tool enables it.

The configured `analyst_agent` must be global. Card nodes/notification recipients
must be card-scoped. Only configured Analyst/Oversight globals may select public
`queue_notification`. Tools are compiled from actual binders, not inferred from
agent labels. The [shipped inventory](../architecture/system-architecture.md#agent-tools)
is the precise tool lookup, not this field table.

### Direct-object capabilities

Each grant has nonempty unique `tools` and, for resourceful tools, nonempty
`resources`. A tool appears exactly once across grants; flattening preserves order.
Every tool in a group must support every resource kind in that group. Clauses are
alternatives, not inherited permissions:

`grants: []` selects no ordinary tools; it cannot satisfy a node's required record
writer or initializer contract. `quality_tools` remains an optional per-agent
operator binding and must agree with the selected quality tool names; it grants no
record/card authority.

```yaml
capabilities:
  format_version: 3
  grants:
    - tools: [write, edit]
      resources:
        - {kind: workspace}
        - {kind: record, scopes: [self], patterns: [status.md]}
        - {kind: record, scopes: [children], patterns: [brief.md]}
    - tools: [create_card]
      resources: [{kind: card, scopes: [self]}]
    - tools: [activate_card, edit_card, reopen_card, cancel_card]
      resources: [{kind: card, scopes: [children]}]
    - tools: [read, glob, grep]
      resources:
        - {kind: workspace}
        - {kind: record, scopes: [all], patterns: ['*']}
    - tools: [websearch]
```

This is a Planner excerpt, not a complete agent. Card resources require unique
nonempty `scopes` and forbid patterns; record resources also require unique nonempty
bounded record-name `patterns`. Workspace resources have neither scopes nor patterns:
they select the existing file surface, not a filesystem ACL. A record must match
scope **and** pattern in the same clause; the example cannot write self brief or
child status. Scopes within a clause are a union:

| Scope | Anchored card agent |
| --- | --- |
| `self` | The harness-bound activation card |
| `children` | Its committed immediate children |
| `descendants` | Its committed strict descendants, including children but not self |
| `all` | Any supported canonically reachable target |

Membership is canonical, never an ID prefix. Global Analyst/Oversight/external
Analyst have no relative anchor: only `all` is legal on their card/record clauses.
For example `{kind: record, scopes: [self, children], patterns: ['design-*.md']}`
is a custom card-agent clause; a global equivalent must use `all`. Custom
self/bootstrap writing is legal when explicitly granted and uses ordinary drafts.
Outside Lean, Planner has self/status and children/brief and Reviewer has
self/review.md and review-*.md. Analyst has all/brief, Executor self/status (native also self/
git-correction.md). Framework record requirements and initializers derive self
writer eligibility from these same compiled tools; creation derives from
`create_card` on its existing parent plus permitted child types.

| Tool family | Supported direct resource / effect boundary |
| --- | --- |
| `list_cards`, `get_card`, `get_tree`, card version list/get/diff | card; filter collections and related summaries before totals/cursors, refuse denied exact targets |
| `read_record_version` | record owner/name, including accepted history |
| `read`, `glob`, `grep`, `write`, `edit` | logical record URL → record; ordinary file → workspace |
| `apply_patch`, `view_image` | workspace only; patch admits all destinations before effects |
| `resolve_workspace_url` | workspace only; card-bound read-mode filesystem observation, no record clause or effect authority |
| `create_card` | existing parent, implicit self for Planner (Manager in Lean), explicit for Analyst |
| `edit_card`, `activate_card`, `reopen_card`, `cancel_card`, `delete_card` | selected card; every supplied deletion root must qualify; functional binding/lifecycle rules still narrow availability |
| `queue_notification` | explicit card; designated recipient and urgency rules remain |
| `checkpoint_source` | implicit self card; active native ownership remains |
| `webfetch` | optional record/workspace save target; omit resources for no-save-only fetch |
| Runtime/control/config/navigation, process/shell, global evidence/session observations, websearch, skill/retrieval, MCP and quality tools | targetless here; omit resources; existing owning restrictions remain |
| `emit_result`, configured actions, hooks, internal publishers | not ordinary agent grants; their explicit framework owners remain |

The default `classic-typed` source selects `resolve_workspace_url` immediately
after `read` for Planner, Executor and Reviewer. Lean does so for all five card
agents. Global agents cannot select it. To opt in for a card agent in an
existing explicit configuration, add a separate entry under that card agent's
`capabilities.grants`: `{tools: [resolve_workspace_url], resources: [{kind: workspace}]}`.
Selecting `read` does not select the resolver, and initializing an existing
configuration does not add the grant.

Webfetch selection permits no-save requests; a save needs both Webfetch's destination
clause and selected `write` on that destination, checked before network and freshly
at publication. Unknown tools/scopes, duplicate tools/scopes/patterns, old agent
`tools`/`record_writes`/`can_create_children`, unsupported kinds, global relative
scopes, misplaced patterns and resources on targetless tools fail compilation.
`all` does not enable missing tools, grandchild activation, owner takeover or
authentication/native/GC/lifecycle bypass. Automatic bootstrap, record prompts,
descendant contexts and broad global evidence are configured workflow feeds, not
scoped read calls: this is not an information-flow or shell sandbox.

With `project_descendant_delivery: on_demand`, entry and stale refresh supply
a fixed navigation cue instead of per-descendant details. Evidence reads still
need the corresponding grants. The workflow's `descendant_context.records`
and `require_unchanged_until_accept` keep their meaning; the runtime still
captures the full selection. Non-project nodes keep inventory delivery where
configured, and nodes without descendant context gain none.

Workflow7 extends
workflow6's authorship/delegation and reviewed-input semantics with the reviewed
card's own accepted configured-bootstrap UUID/version. Terminal promotion of a
freshness review refuses changed accepted assignments and a bootstrap draft that
the same settlement would accept, including written non-required records. Custom
self grants and direct outcomes remain legal; use configured nonterminal acceptance
and fresh review rather than attributing a new assignment to an old verdict. Existing inputs and
retained state do not auto-convert; see [adoption](../runbook/state-adoption.md).

### Prompt declarations

| Declaration | Fields | Default/constraint |
| --- | --- | --- |
| Static: agent role, agent-node task | `reference`, `compactable` | Reference required; compactable defaults true |
| Durable: correction, entry, edge, pending-notification or record prompt | `reference`, `compactable`, optional `compaction_key` | compactable true; a nonempty key is allowed only with compactable false |

The [show-once directive](../architecture/prompts.md#show-once-text) in a selected
host or fragment controls repeated text within one model request. There is no
YAML switch. Neither the directive nor text equality protects an occurrence or
replaces a `compaction_key`.

Under `card_types.*.workflow` format 7, a key remains the exact parsed YAML string, not quote delimiters or
escape spelling. `${POLICY_KEY}`, embedded substitutions, whitespace, case and
Unicode remain literal whether variables exist or not; no key-only missing-variable
warning is emitted. Empty is invalid; whitespace-only is nonempty and is not
trimmed. Static declarations still forbid keys. Body rendering and fragment
inclusion do not transform key identity. The separate Git correction key
[expands before validation](#owners-and-selected-input); prefer stable nonsecret
keys without substitutions. History compares exact stored keys without
re-expansion. See [protection semantics](../architecture/prompts.md#declaration-owned-retention)
and [workflow adoption](../runbook/state-adoption.md#workflow3-literal-protection-keys).

References select `.md` files by the actual override tiers, not by agent name
alone. Globals use shared hosts; card hosts select project-card/shared then bundled
card/shared tiers in root-major order. One-level fragments and host-specific tokens
are compiled. Card-workflow **agent role templates** use the `workflow-agent` host,
which requires exactly one `contractDescription` placeholder after fragment
expansion. Node task and other **process templates** use the `process` host: they
accept `cardType`, not `contractDescription`. Record-context and initializer hosts
have their own tokens and counts. Complete host table and selection rules:
[prompt compiler contract](../architecture/prompts.md#compiler-and-host-contract).

## Oversight

All fields required; bundled values are `enabled: true`, `agent: oversight`,
`interval_seconds: 7200` (template choices, not source-schema defaults).

| Field | Constraint |
| --- | --- |
| `enabled` | Boolean; disabled policy still compiles |
| `agent` | Existing global agent distinct from Analyst; no child creation, record writes or skills; restricted read-only/notification tool inventory |
| `interval_seconds` | Positive number whose milliseconds are finite and positive; not restricted to integers |

The running epoch/cadence is process-local. First check waits a full continuous
eligible interval; no persisted due-time queue. See the complete
[schedule and lifecycle](../spec/system-specification.md#schedule-and-lifecycle).

## Compaction

Path `compaction`; source `compactionSectionSchema`:

| Field | Required/default | Constraint |
| --- | --- | --- |
| `enabled` | Required | Literal true; disabling is not a current option |
| `context_utilization_fraction` | 0.8 | >0 and≤1 |
| `trigger_fraction` | 0.9 | >0 and≤1 |
| `tail_fraction` | 0.25 | 0..1 and≤trigger_fraction |
| `snap` | `keep_straddler_verbatim` | Or `compact_straddler` |
| `summarizer_candidate` | Required | Strict `{provider, account, model}`; provider/model nonempty strings, account nonempty string or explicit null |

Usable input is candidate-specific, subtracting requested output after utilization;
binding freezes positive eligible capacities. Tail is a target of that usable
input, not guaranteed verbatim retention. The fixed summary candidate must resolve
and support its2000-token output request and relevant image capability. Full
arithmetic/whole-round snapping/atomic constraints and failures are owned by
[capacity and accounting](../runbook/diagnosis.md#capacity-and-accounting) and the
[provider-context specification](../spec/system-specification.md#provider-context-and-preparation).
These fractions do not cap cost or ensure a request fits.

## Card types, records and workflow

Path `card_types.<type>`; `project` required in a supplied map:

| Field | Constraint |
| --- | --- |
| `permitted_child_types` | Required array; configured unique types, never `project`; empty means leaf |
| `records` | Required name→record declaration map; exactly one bootstrap record |
| `workflow` | Required workflow7 object below |

At resulting card depth12 creation requires a compiled leaf type. Child permission
and card identity are runtime requirements, not configurable allocation scans.

### Record declarations and initialization

| Field | Required/default | Constraint |
| --- | --- | --- |
| `format` | Required | Literal `markdown` |
| `schema` | Required | Label such as `work-status.v1` |
| `bootstrap` | Required | Boolean; exactly one true per type |
| `initialization` | Optional or null | Strict `{format_version: 1, template: nonblank-string}`; bootstrap initialization forbidden |

Initializer text allows cardType/cardId/cardTitle/nodeId/recordName tokens and direct
fragment includes. It is literal data, not environment expansion or a prompt grant.
Node selection and exact write permission are separate. See the
[coordinated initializer example](../guides/configuration.md#initialize-records-without-inventing-authorship)
and [baseline0/draft/accepted semantics](../runbook/evidence.md#baseline0-drafts-and-accepted-documents).

### Workflow object

| Field | Required/default | Constraint |
| --- | --- | --- |
| `format_version` | Required | Literal `7`, independent of operation/initializer versions |
| `notification_recipient` | Required | Existing card agent used by a workflow node |
| `entries` | Required | Exactly BACKLOG, CHANGED, BLOCKED, STOPPED |
| `entries.<entry>.node` | Required | Existing node; compiler validates identifier |
| `entries.<entry>.prompt` | Optional except required STOPPED | Durable declaration; cannot target action |
| `nodes` | Required | Nonempty node map; all reachable from entries and with a path to terminal |
| `after_activation_commit` | Optional | Strict `{statuses, execution}`; unique nonempty subset done/blocked/failed and action execution |

STOPPED must target the notification recipient's agent node. Nonrecipient DONE
edges require a pending-notification route to that recipient; recipient DONE edges
cannot declare it. Full graph semantics, including interruption and promotion, are
owned by the [workflow engine](../spec/system-specification.md#workflow-engine).

### Node object

| Field | Required/default | Constraint |
| --- | --- | --- |
| `execution` | Required | Discriminated agent/action below |
| `output_record` | Optional | Declared own nonbootstrap record; output-declaring action only, requires exactly continue/updated |
| `initialize_records` | Optional unique ordered record list | Agent only; each declared initializer, matching write pattern and direct write tool |
| `record_prompts` | Optional array | Agent only; each strict `{record, selection, presence, prompt}` |
| `record_prompts[].selection` | Required | accepted/effective |
| `record_prompts[].presence` | Required | required/optional |
| `record_prompts[].prompt` | Required | Durable record-context host declaration |
| `records` | `{}` | Name→strict `{mode: clean\|continue, gate: exists\|updated}` |
| `descendant_context` | Optional | Agent only; strict `{records: record-name-array, require_unchanged_until_accept: boolean}` |
| `edges` | Required nonempty map | Outcome→direct or conditional edge |

Agent record requirements must match record-write authority; clean/updated needs
`write`. Apart from its bound stdout record, action requirements are accepted-only
continue/exists; actions cannot initialize/clean/close records. Conditional record
prompts are fresh same-read observations, not immutable requirement text inferred
from a descriptor. See [same-read record supplier](../architecture/prompts.md#same-read-record-supplier).

After fragment expansion, a `record_prompts` host requires exactly one
`recordSelection`. This expands to one line of text describing the view,
transition or initial observation, current selection and data presentation,
not a JSON object. The host may omit the body or use **one** `recordContent` (JSON
string or null) or **one** `recordDataOrWrite` (the complete labelled field).
Duplicates and mixtures fail compilation. Only the field form enables primary
write references and current accepted-data supplements, and only for a
compactable `effective` input whose record has a nonbootstrap `continue`
requirement on that node. Clean, protected, bootstrap and accepted-view inputs,
and those without a matching requirement, render the field ordinarily. `presence` does
not select this behavior. There is no additional YAML switch.

Lookup for each card host and fragment is project card-specific, project shared,
bundled card-specific, then bundled shared. Even an unchanged override receives
the new text on future renders. Check surrounding JSON and any assumptions
about individual observation fields. An existing value-only or reference-only
override disables both behaviors even for earlier history under the same reference.
If the file is absent, a bundled host selected instead can change with the release.

### Agent and action execution

| Agent `execution` field | Required/default |
| --- | --- |
| `kind` | Literal `agent` |
| `agent` | Existing card-scoped agent |
| `prompt` | Static process-host declaration for the node task |
| `correction_prompt` | Durable declaration |
| `data_inputs` | Optional name→flat data-field declarations |
| `inputs` | Optional name→literal/factual binding |

| Action `execution` field | Required/default |
| --- | --- |
| `kind` | Literal `action` |
| `action` | Exact compiled operation ID, e.g. shell.run |
| `contract_version` | Literal1 |
| `config` | Required; selected operation's strict schema |
| `inputs` | Required map, including explicit args supplier for shell.run |

No model, prompt or session is selected by an action. An operation ID consists
of a namespace and a possibly dotted operation key: at least two dot-separated
components, each matching `[a-z][a-z0-9-]{0,47}`. Use an exact registered ID
such as `shell.run` or `code-quality.javascript.eslint`; syntax alone registers nothing.
Trusted plugin declarations are explicitly compiled modules, not a YAML-installed
service. Reserved shell/git/saivage namespaces do not imply operations exist.
Owner: [operation contracts](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/card-process/operation-contract.ts).

### shell.run config

Owner: [`shellOperationConfigSchema`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/card-process/shell-operation.ts).

| Field | Required/default | Constraint |
| --- | --- | --- |
| `script` | Required | Nonblank literal, at most 4096 UTF-8 bytes; Bash with pipefail, no implicit set-e |
| `cwd` | `.` | Exact project-relative path; no absolute, empty, dot or dotdot components (except sole `.`) |
| `env` | `{}` | Names match `^[A-Za-z_][A-Za-z0-9_]*$`, except the exact, case-sensitive names `PROJECT_ROOT` and `SAIVAGE_ROOT`. Each value must be a literal string of at most 4096 UTF-8 bytes. |
| `timeout_ms` | 120000 | Integer1..600000 |
| `terminate_grace_ms` | 2000 | Integer0..10000 |
| `artifacts` | `[]` | ≤16 unique exact relative paths, no globs |

An accepted name and value length do not establish that a value is nonsecret.
Workflow literals are not a supported way to supply secrets.

Required input `args` is strings. Outcomes are exactly passed(exit_code0),
failed(exit_code≥1), signalled(signal string), timed_out(reason string). An action
node must configure a route for each outcome; the postcommit hook configures no
outcome routes. `output_record` is on the **node**, not in this config or hook.
See the [action example](../guides/configuration.md#add-an-action-before-acceptance).

### Typed inputs and routes

Owner: [`operation-routing.ts`](https://github.com/salva/saivage-v3/blob/HEAD/src/runtime/card-process/operation-routing.ts).
Flat fields are string (optional enum), integer (optional safe min/max), boolean
or strings. Field names are letter-led lowercase letters/digits/underscore≤48;
max32 fields,≤4096UTF-8 bytes/string,≤256 list elements,≤64KiB encoded values. No
nested objects, defaults, coercion or expression evaluator. Private operation fields
cannot route, feed another node or be retained as public observations.

| Shape | Fields / constraints |
| --- | --- |
| Base input binding | Exactly `{literal: string\|boolean\|safe-integer\|string[]}` or `{source: card_id\|card_type\|card_title\|committed_status}`; committed_status hook-only |
| Direct route | Required target, optional durable prompt, pending_notifications and inputs |
| Node target | Exactly `{node: identifier}` |
| Terminal target | Exactly `{terminal: DONE\|BLOCKED\|FAILED, promote: current\|{latest_node: identifier}, export_records: record-name-array}` |
| `pending_notifications` | Exactly `{node, prompt}`; recipient agent recovery alternative on nonrecipient DONE only |
| Route `inputs` | Destination field→`{output: predecessor-field}`; terminal routes cannot bind inputs |
| Conditional edge | `{cases: [...], otherwise: direct-route}`; action only,1..8 cases |
| Each case | Direct-route fields plus required unique `id` and `when: {field, op, value}` |
| `when` | eq (typed scalar equality), gt/gte/lt/lte (integer only); scalar value string/boolean/safe-integer |

First matching case wins after full operation-return validation. All incoming
routes/lifecycle entries/pending re-entry must supply every destination input
exactly once, with compatible bounds. Agent predecessor outputs are not invented.
Promotion by latest_node must name a real reachable predecessor; export and record
context closure is compiler-checked. Agent prompts cannot target actions.

Typed handoff **excerpt**, assuming a declared compatible integer output `count`
and destination input `findings`:

```yaml
# On an action outcome route:
target: { node: assess }
inputs: { findings: { output: count } }
# In assess.execution:
# data_inputs: { findings: { type: integer, min: 0, max: 1000 } }
```

This does not claim shell.run returns `count`; it demonstrates the binding shape
for an explicitly compiled operation declaring that field. Nonempty selected agent
entry data is delivered once as quoted compactable facts, not tool/write authority.

## Outbound MCP YAML

Path `mcpServers.<name>`; two disjoint strict shapes:

| Field | stdio | streamable-http |
| --- | --- | --- |
| `format_version` | Required literal 1 | Required literal 1 |
| `policy` | Required `{controllerCardId,exposure:card|subtree}` | Same |
| `transport` | Required literal stdio | Required literal streamable-http |
| `command` | Required nonempty string | Not accepted |
| `args` | Optional string array | Not accepted |
| `env` | Optional string→string map | Not accepted |
| `url` | Not accepted | Required absolute HTTP(S) URL |
| `disabled` | false | false |
| `autostart` | true | true |

YAML connections use normal interpolation. Dynamic
`.saivage/config/mcp-servers.json` uses `format_version:2`,
`type:mcp-server-definitions`, `servers:{name:{connection,policy}}`. Connections
remain literal and never autostart; they cannot collide with YAML names. Transport config,
tool grants, live binding and discovered catalog are distinct. Definition edits do
not hot-rebind the whole runtime. Full example and operations:
[outbound MCP](../runbook/mcp.md#saivage-tools-to-configured-mcp-servers).

Policy is mandatory for retained inputs; no absent-policy project-wide default.
Root plus subtree means Project-wide. Generic independently selected operations
remain targetless; card callers need canonical live exposure for calls and
controller/ancestor authority for management. Globals require explicit registration
anchors. `mcp_server_set_scope` is optional and dynamic-only, preserving connection
identity; YAML policy uses normal input/restart adoption. Reset preserves definitions
and does not convert old inputs. See [state adoption](../runbook/state-adoption.md).

## Server YAML

`server.host` is a string default `0.0.0.0`; `server.port` is a positive integer
default8080. YAML does not admit0 and does not itself impose the CLI65535 upper
bound. Do not advertise wildcard binding without deployment-owned confinement.
Actual listener parsing/binding is a separate startup boundary; port0 is available
only through startup CLI/env. There are no YAML operator-token, inbound Analyst or
private failed-request-capture fields.

## Startup-only CLI and environment

These are **not YAML keys**. `start` singleton options reject duplicates; other
commands do not inherit start flags. Runtime-control CLI commands use only the
verified live lock's published endpoint/auth, not these startup inputs.

| Selection | Precedence/default or constraint |
| --- | --- |
| Project | `--project-root`→SAIVAGE_PROJECT_ROOT→cwd; canonical existing root |
| Config | `--config`→SAIVAGE_CONFIG→project/.saivage/saivage.yaml |
| Host | `--host`→SAIVAGE_HOST→server.host |
| Port | `--port`→SAIVAGE_PORT→server.port; CLI/env integer0..65535, selected raw input validated without fallback |
| `--create-runtime` | Explicit initial-runtime publication option, not repair/reset |
| SAIVAGE_API_TOKEN | Unset disables operator auth; blank/padded fails; never a URL token |
| NODE_ENV | production default; development/production/test |
| LOG_LEVEL | info default; fatal/error/warn/info/debug/trace/silent |
| `--failed-provider-diagnostics UUID` | CLI-only, off by default; sensitive bounded private capture, not a persisted setting/environment alias |

Failed-request capture consequences/retention are in
[private failed-request captures](../runbook/diagnosis.md#private-failed-request-captures).
Bind/auth/service setup is in [deployment](../runbook/deployment.md#start-inputs).
The browser has no token login; use [private browser credential setup](../runbook/deployment.md#browser-credential-setup).
Credential environment is not automatically passed
to child commands; the [command allowlist](../runbook/deployment.md#child-command-environment)
owns that separate contract.

### Inbound Analyst startup selection

| Input | Default/constraint |
| --- | --- |
| `--analyst-mode` | internal default; internal/external/both |
| `--analyst-mcp-host` | Optional external/both only; default `127.0.0.1`; one concrete unbracketed IPv4 dotted-decimal address or native unscoped IPv6 literal (canonicalized). Internal rejects any explicit value. Rejected: wildcards `0.0.0.0`/`::` (including expanded spellings), DNS names including `localhost`, URLs/schemes, brackets, ports, paths, zone identifiers, whitespace/empty values and IPv4-mapped IPv6. Startup-only; not `--host`, `SAIVAGE_HOST` or YAML `server.host` |
| `--analyst-mcp-port` | Required external/both; decimal integer1..65535; independent of `--port` and of the MCP host |
| `--analyst-mcp-principal` | Required external/both; letter-led lowercase letters/digits/hyphens≤64; credential-holder label, not verified identity |
| `--analyst-mcp-tools` | Required external/both; nonempty unique comma-separated exact subset of configured Analyst canonical tools; no wildcard/role inference |
| SAIVAGE_ANALYST_MCP_TOKEN | Required external/both, nonblank/unpadded, different from operator REST token |

There are **no mode/host/port/principal/tools environment aliases**, and no YAML
or operator-host inheritance for the MCP host. Internal mode rejects unused external
settings/token. Selected startup settings are immutable. External-only disables internal
submissions before ingress/provider, not internal history inspection. Both exposes
concurrent operations, not shared chat/lease.

`--analyst-mcp-tools` is a separate, unversioned input. Even with corrected
capability YAML, a stale `reorder_child` in the list rejects the entire launch.
Removing it from a singleton leaves no valid selection. In either `external`
or `both`, the operator must explicitly select an authorized, supported nonempty
subset of the corrected Analyst grants. Startup does not drop names, substitute
tools, broaden grants, or switch modes. See
[capability input adoption](../runbook/state-adoption.md#current-agent-capability-input-cutover).

The listener binds `--analyst-mcp-host` (default `127.0.0.1`) on `--analyst-mcp-port`,
at a project-digest-bound path. Startup prints the exact `Analyst MCP:` URL; use that
URL and do not construct a guessed one. The printed URL's authority is the configured
address, with IPv6 bracketed and port 80 omitted. An operator wildcard `--host` does not
change this listener. Synthetic example: `--analyst-mcp-host 192.0.2.7 --analyst-mcp-port 8082`
prints an endpoint on `192.0.2.7:8082`; that is not a deployed address. The full
[inbound procedure](../runbook/mcp.md#external-client-to-analyst) owns protocol2025-11-25,
initialize/context/discovery, mandatory JSON+event-stream Accept/header requirements,
separate bearer, no Origin/query/session/batch/GET stream, and calls surviving
disconnect. Project Stop does not close this application-owned listener.

## What lookup does not establish

Schema acceptance is not workflow compilation, runtime capability binding, whole
retained-history compatibility, remote credential validation or provider delivery.
Read [participating identity changes](../runbook/state-adoption.md#participating-identity-changes)
before replacing installed maps, and [durable source evidence](../architecture/durable-format-changes.md#current-source-baseline)
when comparing releases. This reference performs no conversion or live adoption.

### Check a missing agent model route

If compilation reports
`Configuration workflow compilation failed: an agent's model_route does not name a route in models.routes.`,
find the affected entry under `agents` in the selected configuration. Compare
its `model_route` value after interpolation with the keys actually defined under
`models.routes`. If you do not already know which entry is affected, check the
`agents` entries for a value with no matching route key. An inherited name such
as `constructor` counts only if it is explicitly defined as a route key.

The diagnostic does not identify the agent or its configured value. `model_route`
and `models.routes` in the message describe the relationship to check, not
field metadata.
