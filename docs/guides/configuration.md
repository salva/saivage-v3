# Configure an instance

For the [attendance trial](getting-started.md), see the
[single-model example](getting-started.md#provider-routes-and-summary).
For a different **new project**, choose how the team will work before `init`.

**Already initialized?** Don't repeat `init` to change the team. It preserves
existing YAML, prompts and the template marker. An explicit profile must match
`.saivage/config/template.json`. Identify the [selected inputs](../reference/configuration.md#command-specific-input-selection)
and follow [stopped adoption](../runbook/state-adoption.md#selected-configuration-and-prompts)
before editing them. The usual file is `<target>/.saivage/saivage.yaml`;
unknown keys fail.

Go straight to [models](#wire-provider-routes-and-summary), [tool permissions](#select-agents-tools-and-skills),
[quality checks](#opt-in-to-native-quality-evidence), [MCP](#connect-outbound-mcp-tools)
or [workflow changes](#configure-workflows-and-records). After editing,
[check what the server loaded](#change-stopped-inputs-deliberately).

## Choose a fresh profile

Bare fresh `init` selects `classic-typed`. To choose another bundle, specify
`--profile NAME` at that same step. Only `classic-git` enables native Git.

- **Specialized steps by work type:** keep `classic-typed`. For simpler
  project/goal planning and review with single-node leaves, choose `classic`.
- **Different guidance on the same typed graphs:** `paad-typed` adapts
  [planning and architecture review](../architecture/prompts.md#optional-paad-typed-guidance);
  `newloop` emphasizes [intent, progressive planning and evidence](../architecture/prompts.md#optional-newloop-guidance)
  for code or other assets. Both use the unextended typed base.
- **Explicit challenge, acceptance and debt decisions:** [newloop2](../spec/system-specification.md#newloop2-explicit-review-loop)
  changes the graph, including a goal-only return for incorporation.
- **Separate design and delivery reviews with fewer prescribed leaf steps:**
  [lean](../spec/system-specification.md#lean-design-and-delivery) gives each project
  and goal four sessions: Planner writes `plan.md`, Design Reviewer checks the
  design, Manager writes child briefs and dispatches work, Acceptance Reviewer
  assesses delivery. Each leaf has a single Executor. With Analyst and Oversight
  that's seven agents on five routes: `manager` shares `planner` and
  `design-reviewer` shares `reviewer`.
- **Native source ownership on classic graphs:** `classic-git` needs
  [separate commissioning](#commission-native-git), not the trial's default init.

All include nine types: project, goal, architecture, code, test, doc, data, research
and ops. Root review returns to Planner assessment except in `newloop2`
(Reviewer debt decision) and `lean` (Acceptance Reviewer decides). The
[exact graph table](../spec/system-specification.md#shipped-project-completion-and-profile-graphs)
shows the outcomes rather than relying on role names.

### What changes besides the graph?

Using [Curtis Poe's PAAD](https://curtispoe.org/paad/) to challenge an
early specification outside Saivage doesn't require or select `paad-typed`.
The shipped `newloop` and `paad-typed` profiles change instructions. Neither comes with evidence of a
measured improvement in model quality. Newloop enables no optional quality tools.

After fresh init and before first launch, compare the selected
[project guidance hooks](../architecture/prompts.md#project-specific-guidance-hooks)
with your development rules. The [trial's four fragments](getting-started.md#target-guidance)
illustrate the fresh default only. Preserve existing customizations; later
changes need [stopped adoption](../runbook/state-adoption.md#selected-configuration-and-prompts).

Only the default (Planner, Executor, Reviewer) and Lean (all five card agents)
grant `resolve_workspace_url` out of the box. Both set `agents.reviewer.project_descendant_delivery: on_demand`
for root review instead of sending a detailed descendant inventory.
This changes the automatic message, not review scope, access or acceptance.
Leaving the [agent setting](../reference/configuration.md#agents) out keeps
the detailed inventory, even if `card_types` is omitted too. Goal reviews
still get the inventory. For existing projects, see
[selected configuration and prompts](../runbook/state-adoption.md#selected-configuration-and-prompts).

With YAML absent, init compiles against selected prompts and existing overrides,
copies missing prompts without overwriting existing destinations, writes the
marker and publishes YAML last. Omitting `card_types` selects the complete
bundled classic-typed type map, not a merge with a partial custom map. Supply a complete
closed map when defining it yourself. Verify the compiled result in **System →
Installed workflows** after an authorized fresh start, not merely saved YAML.
Hand-authored inputs relying on omitted maps or bundled prompt fallback can resolve
differently or fail under a new release; a changed source default does not establish
safe adoption of retained state.

## Wire provider, routes and summary

All bundles start with `providers: {}`. Use the tutorial's
[three-section example](getting-started.md#provider-routes-and-summary) to connect
one service. To check a different setup, trace **agent → route → model →
provider**. For example, `agents.executor.model_route` selects `executor`
under `models.routes`. Its candidate `trial-model` must appear in
`providers.trial-provider.models`. Check every participating agent this way.

`temperature` is required on a route, but public Responses doesn't send it.
Check the [actual request requirements](../reference/configuration.md#public-responses-requests)
against each service. Keep credentials private and supply them to the
server process, never in commands or shared output.

The summarizer is a separate connection choice. `compaction.summarizer_candidate`
names exactly one provider, account and model. It doesn't follow an agent's
route or use its alternatives, even when both jobs use the same model.

### Check the wiring

First compare requested output with the real model's `maxOutputTokens`.
The example's 65,536 covers the Executor's 8,192, the other routes' 4,096
and the fixed summary request of 2,000. Then calculate usable input for
each candidate: multiply the actual context window by the utilization
fraction, round down and subtract the requested output.

| Job | Example input allowance in tokens |
| --- | --- |
| Executor | `floor(0.8 × 400000) − 8192 = 311808` |
| Summary | `320000 − 2000 = 318000` |

Both need positive allowances. The complete request, including instructions,
history, tool definitions and any images, still has to fit. These numbers
neither cap spending nor guarantee space for a particular request. For a
refusal see [capacity and accounting](../runbook/diagnosis.md#capacity-and-accounting).

### Use a text-only model

For a fresh text-only model set `imageInput: false` and remove this **entire**
list item from `agents.<name>.capabilities.grants` for `analyst`, `reviewer`
and `executor`, plus `design-reviewer` in Lean:

```yaml
- tools: [view_image]
  resources: [{kind: workspace}]
```

Keep unrelated grants. In a custom multi-tool grant remove only `view_image`
and keep valid resources for the remaining tools. Leave no empty `tools`
or orphan `resources`. The `openai-chat-completions` transport cannot carry
images. Removing the tool does not
convert retained image history: later primary and summary requests containing
images still need compatible candidates.

### Add a named account

`account: null` selects the implicit provider account. A named account
eligible for the same model displaces it. Omitting the account's model list
inherits **all** provider models, so even an account intended for one agent
can break summary selection. Restrict its list or select an eligible named
account explicitly for summaries.

Responses rejects a nonempty `authProfile` on account **or** provider, even
with a key. An absent account key inherits the provider key; an empty one
doesn't. [Credential checks](../reference/configuration.md#providers-and-accounts)
happen at request setup. Startup checks local declarations, not remote access.

### Keep the bundled model split instead

Keep generated routes and compaction and populate providers instead. Project
and goal Planner use `candidates: [gpt-6.3-astra]`, `temperature: 0.7`,
`max_tokens: 4096`. Planner needs tools and exclusive choice, not images.
Only Oversight uses `planning` (prefers `gpt-5.6`). Analyst and Executor
select `gpt-6.2-sol` directly; Reviewer uses `review`, preferring that same ID.
List each exact model at provider level and on any intended restricted account.
Qualify transports, including Codex or custom gateways, separately.

### Expand routes and budget for fallback

Every named agent selects a `model_route`. Each route uses **either** candidates
or a profile, with required temperature/output limit. Profiles expand preferred
then allowed IDs; equivalents and failover append choices in documented order.
Empty `equivalents`/`failover` add nothing; they do not disable explicit candidates
or provider/account selection. Provider priority defaults **50**, account priority
**100**, lower first. See [model routes](../reference/configuration.md#models-and-route-expansion).

Check actual context and output limits on every fallback too. Saivage won't
compact just to fit a smaller alternative. The bundled summarizer still selects
`{ provider: openai, account: null, model: gpt-6.2-sol }`: `openai` must list
Sol and no named account there may serve it unless you change the tuple.

### Request different reasoning levels from one model

Use separate routes if Planner and Reviewer need different effort. This
**custom excerpt** assumes their `model_route` values are `planner` and
`reviewer` and both resolve to the same qualified `openai-responses` account
and model. It replaces Reviewer's `review` profile selection. None of the seven
bundles sets `reasoning_effort`. Qualify `gpt-6.3-astra` separately from
the trial model, including explicit image capability for image-enabled Reviewer;
the model ID alone does not supply it.

```yaml
models:
  routes:
    planner: { candidates: [gpt-6.3-astra], reasoning_effort: high, temperature: 0.7, max_tokens: 4096 }
    reviewer: { candidates: [gpt-6.3-astra], reasoning_effort: low, temperature: 0.2, max_tokens: 4096 }
```

This illustrates request settings, not a working bundled workflow or an
end-to-end model qualification. With an explicit `reasoning_effort` override,
every candidate on that route must use `openai-responses`. A mixed transport
chain on that route blocks startup.

Before opting in, qualify **every** serving account, model and endpoint,
including equivalents and fallbacks, for the chosen level with the actual
tools and output limit. Higher effort can cost more, take longer and leave
less of `max_tokens` for visible output;
Saivage reserves no extra tokens. Check the summary candidate independently.

Replace only those two entries under `models.routes`. Keep all other routes
and profiles. Saving alone doesn't rebind agents.

## Select agents, tools and skills

Start from the generated agent declaration; edit its exact capability grants rather
than adding a broad global grant. This reduced Planner declaration illustrates the
singular grammar, not the complete shipped tool inventory:

```yaml
planner:
  prompt: { reference: planner, compactable: true }
  capabilities:
    format_version: 3
    grants:
      - tools: [create_card]
        resources: [{kind: card, scopes: [self]}]
      - tools: [edit_card, cancel_card, activate_card, reopen_card]
        resources: [{kind: card, scopes: [children]}]
      - tools: [list_cards, get_card, get_tree]
        resources: [{kind: card, scopes: [all]}]
      - tools: [read, glob, grep]
        resources:
          - {kind: workspace}
          - {kind: record, scopes: [all], patterns: ['*']}
      - tools: [write, edit, webfetch]
        resources:
          - {kind: workspace}
          - {kind: record, scopes: [self], patterns: [status.md]}
          - {kind: record, scopes: [children], patterns: [brief.md]}
  model_route: planner
  session: card
  skills: false
```

The tool must exist in the selected global/card binding; duplicates fail. A record
name and relationship must match the same clause: self/status plus children/brief
does not grant self/brief. Creation additionally needs the parent's permitted-child
type. Globals have no self anchor and use only `all`. Public `queue_notification`
is selected only for configured Analyst/Oversight. See the complete
[capability grammar and tool matrix](../reference/configuration.md#direct-object-capabilities)
before changing scope. For existing YAML, follow
[capability input adoption](../runbook/state-adoption.md#current-agent-capability-input-cutover);
init does not convert it.

`skills: true` must agree with selecting `skill`. Optional target-project
`.saivage/skills/index.json` entries use configured skill-enabled agent names:

```json
[
  { "name": "release-checklist", "file": "release.md", "target_agents": ["executor"] }
]
```

Here `executor` must actually exist and be skill-enabled. File paths are relative
to `.saivage/skills/` and cannot escape it. A missing index is legitimate; `[]` is
empty. Selection makes a skill available for explicit tool use, not automatic
prompt injection. This runtime catalog is separate from OpenCode development skills.

### Optional Analyst recovery skill

Enabling skills supplies no content. For a new or existing project, an operator
may explicitly copy the matching-release source document
`docs/runbook/analyst-recovery.md` to
`.saivage/skills/analyst-runtime-recovery.md` under the verified target root.
Create the skills directory if absent and install only to an absent destination
with a no-overwrite operation. Reconcile any existing customization separately.

Add this entry to the existing `index.json` array, retaining unrelated entries
and their order (this is an entry, not a replacement catalog):

```json
{ "name": "analyst-runtime-recovery", "file": "analyst-runtime-recovery.md", "target_agents": ["analyst"] }
```

Substitute the actual configured skill-enabled agent name for `analyst`; that
agent must select `skill` in its capabilities and set `skills: true`. An operator may explicitly
create a missing index array; runtime bootstrap never does. Do not overwrite an
existing index or customized same-name file. Preserve project instructions and
custom skill names/content when reconciling updates.

Use `skill({})` to list names and `skill({name:"analyst-runtime-recovery"})` to
load exact procedure content if listed. Missing catalog means an empty list, not
default recovery content; use current tool help and essential role direction
instead. No automatic matching, injection, installation or update occurs.

Installation/version updates alone neither supply this optional catalog nor
change materialized role overrides. Explicitly adopt the revised selected Analyst
role while preserving customization through
[stopped prompt adoption](../architecture/prompts.md#loaded-configuration-and-installed-adoption).
List/read consumes fresh skill input at use, not hot-reloaded role text. Skill
output is ordinary tool-result context, not permanently protected or automatically
reloaded after compaction; a later request can explicitly load needed detail again.

### Enable explicit image inspection

Select `view_image` only for intended participants, with compatible routes and
summary capability. Bundled Analyst/Executor/Reviewer and Lean Design Reviewer include it. Example tool
input, not YAML:

```json
{ "path": "screenshots/settings.png", "max_dimension": 1600 }
```

`max_dimension` defaults to 1600. Use an integer from 1 to 16384 or `"original"`.
Original skips spatial reduction, not orientation, normalization or limits.
Ordinary `read`/stdout is text, not image inspection. The source must be one static
raster of at most 32 MiB and 40 million pixels. The selected PNG must fit
16 MiB and the image-bearing wire request 32 MiB.
Avoid secrets in pixels: they cannot be text-redacted. See
[current versus recorded images](../runbook/evidence.md#current-file-versus-recorded-image)
and [native dependencies](../runbook/deployment.md#native-image-dependencies).
The [image accounting contract](../spec/system-specification.md#explicit-image-observations)
owns the bytes/raster reservation formula and documented Sol/Astra model limits;
those estimates are not billing, provider preprocessing equivalence or guaranteed fit.
Recorded snapshots remain retained evidence even when compaction omits narrative;
there is no image garbage-collection promise.

## Opt in to native quality evidence

First provision the [qualified pinned tools](../reference/quality-tool-qualification.md)
and offline native configuration. These paths are examples, not installed
defaults. Treat configuration and plugins as trusted code; keep secrets out.

Choose who decides when to check. For an on-demand tool the Executor can
call, make **both** inserts below. A grant without its binding, or a binding
without its grant, fails configuration. For a required workflow step, use
the [action alternative](#run-quality-analysis-as-a-workflow-step) instead.

For the generated default Executor, append this item to
`agents.executor.capabilities.grants` (format 3), without `resources`:

```yaml
- tools: [code_quality_javascript_eslint]
```

Under `agents.executor`, beside `capabilities`, add this binding. Keep the
other fields and grants. Neither half is valid alone.

```yaml
quality_tools:
  format_version: 1
  code_quality_javascript_eslint:
    cwd: .
    native_config: analysis/eslint.config.mjs
    source_paths: [src]
    exclusions: [src/generated]
    node_binary: /opt/node/bin/node
    eslint_module: analysis/node_modules/eslint
    timeout_ms: 30000
    terminate_grace_ms: 2000
```

`code_quality_javascript_eslint` accepts only `{}`. Requests cannot change
scope or publish a record. For TS or Ruff use the corresponding
[binding and strict config](../reference/configuration.md#quality-actions).

### Run quality analysis as a workflow step

Use this partial `execution` declaration on an action node. It needs the
same provisioned tools and trusted config, but no agent grant or binding.
The exact registered ID includes a namespace and dotted operation key.

```yaml
execution:
  kind: action
  action: code-quality.javascript.eslint
  contract_version: 1
  config:
    cwd: .
    native_config: analysis/eslint.config.mjs
    source_paths: [src]
    exclusions: [src/generated]
    node_binary: /opt/node/bin/node
    eslint_module: analysis/node_modules/eslint
    timeout_ms: 30000
    terminate_grace_ms: 2000
  inputs: {}
```

Supply all five routes: `clean` and `findings` to ordinary assessment,
`analysis_failed`, `timed_out` and `signalled` to diagnosis, not automatic
DONE. Optional `output_record` needs a declared nonbootstrap record with
`continue/updated`; [action publication](#add-an-action-before-acceptance)
is separate from tool evidence.

## Commission native Git

Use `classic-git` only for a fresh target in an existing Git checkout, not to
switch a retained project. Before running the example:

1. [Check repository eligibility](../reference/configuration.md#repository-eligibility):
   clean attached delivery branch, unused private and work refs, supported real
   index and round-tripping source. Hooks still run. Checkpointing preserves
   eligible final bytes, **not** the distinction between staged and unstaged edits.
2. Choose all four inputs: delivery branch, private ref namespace, source
   roots and exclusions. Use literal paths, not globs; exclude `.git` and
   `.saivage`. Every tracked path, even if unchanged, must fall within a
   source root and outside all exclusions. Git must already ignore
   `.saivage/` independently of the [policy exclusions](../reference/configuration.md#native-git-policy-declarations).
3. Check integrations. Global source writes require stopped, clean commissioned
   delivery. Enabled outbound MCP definitions are incompatible; retained
   dynamic connections can also block startup.

Check these prerequisites before `init`: a missing Git ignore rule or an
out-of-scope tracked file can prevent commissioning **after** `init` has
written prompts, the template marker, YAML and project identity.

Substitute verified paths and your actual policy in this synthetic example:

```bash
cd -- "/absolute/path/to/fresh-delivery" &&
  node "/absolute/path/to/saivage-v3/bin/saivage.js" init --profile classic-git \
  --git-delivery-branch main --git-private-ref-namespace refs/saivage/example \
  --git-source-roots '["."]' --git-excluded-paths '[".git",".saivage"]'
```

Supply all four values once. Partial, duplicate or
OFF-profile options fail. Supplied values must match any preserved complete
ON policy exactly. The classic builder supplies squash, preservation and
review/correction bindings. Compilation alone does not commission a repository:
the lifecycle-held initializer does, leaving the delivery checkout selected
without a Run. See [native Git ownership](../architecture/system-architecture.md#native-git-dependent-implementation-boundary)
for how work returns to the parent.

## Observe sources

Optional [observed source definitions](../reference/configuration.md#optional-observed-source-inputs)
select logical code/docs/skill views. The [prepare/adopt procedure](../runbook/observed-collections.md)
generates private native deployment inputs without indexing or starting services.
Native watcher adoption is separate; lexical-only small-file coverage is valid,
and original-source inspection remains authoritative.

## Configure workflows and records

A card type declares permitted children, records and `workflow.format_version: 7`.
Exactly one record is bootstrap; it supplies accepted objective context. Other
records may have absence-only starter data. Nodes select an agent or action,
completion record gates and outcome edges. All four lifecycle entries must resolve;
STOPPED requires a recovery prompt and must target the designated card-scoped
`notification_recipient`. Interruption routes to that recipient, not an old
invocation resumed from a transcript.

For graph changes, use the [developer workflow task](development.md#change-a-workflow-at-its-compiler-boundary)
and [exact field lookup](../reference/configuration.md#card-types-records-and-workflow).
Compiler closure includes topology, tool authority, prompt hosts, records,
incoming typed values and terminal promotion, not just YAML parsing. An unused
declaration is not equivalent to a participating retained identity; see
[participating identity changes](../runbook/state-adoption.md#participating-identity-changes).

### Add an action before acceptance

This **complete node excerpt** requires surrounding `assess`/`repair` nodes, lifecycle
entries and a declared nonbootstrap `check-report.md` record. It is not a full
workflow. It preserves a real command report before agent assessment:

```yaml
check:
  execution:
    kind: action
    action: shell.run
    contract_version: 1
    config:
      script: 'npm test -- "$@"'
      cwd: .
      env: { CI: '1' }
      timeout_ms: 120000
      terminate_grace_ms: 2000
      artifacts: [reports/test-summary.txt]
    inputs: { args: { literal: [--runInBand] } }
  output_record: check-report.md
  records:
    check-report.md: { mode: continue, gate: updated }
  edges:
    passed: { target: { node: assess } }
    failed: { target: { node: repair } }
    signalled: { target: { node: repair } }
    timed_out: { target: { node: repair } }
```

Here `passed` leads to assessment, **not** DONE. The other three outcomes
lead to repair. An accepted command report says what the command printed,
not whether the software meets the brief.

`shell.run` requires all four outcomes. Scripts are literal Bash with pipefail,
not implicit `set -e`; `args` are separate argv and belong in quoted `"$@"`, not
interpolated syntax. YAML does not substitute environment variables in action
config or inputs; Bash still expands the script at runtime. Use `env` for
explicit nonsecret values such as `CI: '1'`. The compiler checks names and value
lengths, not whether a value is secret. Workflow literals are not a supported
way to supply secrets. The child starts with the sanitized environment and the
runner's `PROJECT_ROOT` and `SAIVAGE_ROOT`; `env` can override inherited values
but cannot supply either exact root name. Artifacts are at most 16 exact relative
paths, not globs or captured historical contents.

Omit `output_record` and use `records: {}` for capture-only execution. Binding
requires an exact declared nonbootstrap record and `continue/updated`. An open
draft blocks launch/publication. Eligible complete stdout is substantive strict
UTF-8 without NUL, at most 1 MiB, copied without trimming, truncation or stderr fallback.
It is factual `action-output` authorship with a command-stdout descriptor, not a test verdict; equal text from a fresh
invocation can become another accepted document. Actions cannot initialize/clean/
close records; other action requirements are accepted-only `continue/exists`.
Compiled plugins declaring returned-text use the same binding and acceptance owner,
with separately validated copied text rather than a plugin-selected capture path.
No-output actions cannot bind a destination. See the
[four-family cutover](../runbook/state-adoption.md#generalized-action-output) before
adopting this workflow input against retained state.

Typed routing supports action cases and predecessor output handoff, not arbitrary
expressions. Agent inputs use declared flat `data_inputs`; every entry/route must
supply each required field exactly once. A source such as `card_title` is a fact,
not new instructions. See [typed inputs and routes](../reference/configuration.md#typed-inputs-and-routes).

An optional `after_activation_commit` action runs only after a natural selected
done/blocked/failed outcome. It is advisory: it cannot undo DONE. Required build/test
checks belong in nodes **before** DONE. No startup/Stop/recovery replay or lost
result authorizes a retry. Pause gates providers; an admitted action chain can
continue. See [execution evidence](../runbook/evidence.md#action-execution-and-stdout).

### Initialize records without inventing authorship

To give a new `status.md` a starting structure, make two changes in the same
card type. Declare the template under `records`, then select it on the agent
node and require an update there. Merge these excerpts into the existing maps.
Without a matching self `write` grant for that agent, compilation fails.

<div v-pre>

```yaml
# Under card_types.<type>.records:
status.md:
  format: markdown
  schema: work-status.v1
  bootstrap: false
  initialization:
    format_version: 1
    template: |
      # {{cardTitle}}
      Card: {{cardId}} ({{cardType}}), step {{nodeId}}, record {{recordName}}

# On its agent node, beside execution/edges:
initialize_records: [status.md]
records:
  status.md: { mode: continue, gate: updated }
```

</div>

Only a record with no head gets starter text (**Baseline0**). An existing
head suppresses it even after draft discard leaves the record empty. Neither
Baseline0, draft 0 nor an empty draft meets the authorship requirement.
`clean` is a separate entry operation, not rerendering. Initializer
hosts allow the five shown tokens and direct fragments, no bootstrap initializer,
nested include or general interpolation; `${NAME}` stays literal. Starters are data,
not runtime prompt authority or review approval. Full semantics:
[entry data and record initialization](../architecture/prompts.md#entry-data-and-record-initialization).

## Set context budgets and Oversight

The provider example shows default compaction fractions. Utilization determines
usable input after output allowance; trigger and tail are fractions of that usable
input, not dollars or exact retention promises. `tail_fraction` cannot exceed `trigger_fraction`.
Whole rounds/atomic groups and straddler policy can retain more than the preferred
tail; fallback can cover more. The summarizer uses its own capacity. There is no
absolute-budget/completion-reserve legacy setting. See
[capacity and accounting](../runbook/diagnosis.md#capacity-and-accounting).

Oversight section excerpt:

```yaml
oversight:
  enabled: true
  agent: oversight
  interval_seconds: 7200
```

It uses a distinct global agent, read-only tools, no record writes, child creation,
skills or MCP. Configuration still compiles when disabled. The first check waits
one full continuous eligible running interval; Pause/Stop discard the wait. It can
notify a planning-capable card, not repair work directly. See
[Project Oversight](../spec/system-specification.md#project-oversight).

## Connect outbound MCP tools

Check [outbound MCP requirements](../runbook/mcp.md#saivage-tools-to-configured-mcp-servers)
first. **Native Git ON rejects enabled YAML connections.** Retained dynamic
definitions can independently block startup. `autostart: false` defers
connection; it doesn't disable either example.

With native Git off, merge only the entries you need into `mcpServers`,
substituting trusted destinations. Both examples expose the connection
project-wide (`project` plus `subtree`). Neither grants a tool or configures
the inbound Analyst listener.

```yaml
mcpServers:
  documentation-tools:
    format_version: 1
    policy: {controllerCardId: project, exposure: subtree}
    transport: streamable-http
    url: https://tools.example.invalid/mcp
    disabled: false
    autostart: false
  local-tools:
    format_version: 1
    policy: {controllerCardId: project, exposure: subtree}
    transport: stdio
    command: node
    args: [/absolute/path/to/server.js]
    autostart: false
```

Select `mcp_server_control`, `mcp_tools` and
`mcp_tool_call` independently where intended. Start/discover before calling with
fresh binding/catalog identities. Restart is not catalog refresh; HTTP local stop
does not terminate the remote service. Dynamic registered definitions are separate
literal connections with no autostart, not YAML merges. Exact lifecycle, deadlines,
native ordered images/text, roots and the pinned browser recipe are in the
[outbound MCP procedure](../runbook/mcp.md#saivage-tools-to-configured-mcp-servers).

To expose **external client→Analyst**, choose immutable `start --analyst-mode`
inputs, the optional startup-only `--analyst-mcp-host` (default loopback) and
`--analyst-mcp-port`, and the separate `SAIVAGE_ANALYST_MCP_TOKEN`; these are not
`mcpServers` fields and are not inherited from the operator host. Use the
[inbound procedure](../runbook/mcp.md#external-client-to-analyst) for exact subset,
the printed project-bound URL, protocol handshake and headers.

## Change stopped inputs deliberately

After reconciling stopped inputs, start a fresh process with matching server
and web assets. Compare **System → Configuration** (saved routes) with
**Installed workflows** (startup bindings and graph). If they differ, check
the selected YAML and prompt overrides before requesting work. Editing disk
doesn't change the running team.

Supported Analyst `reconfigure` operations (agent route,
model failover, server host/port) fresh-read and validate/compile the candidate,
**publish** next-start YAML and return `requires_restart: true`. This is neither
general invalid-schema repair nor live rebinding. Outbound MCP lifecycle operations
have their own current-entry reload rules, not whole-runtime reconfiguration.

Use the [canonical interpolation rules](../reference/configuration.md#owners-and-selected-input)
to distinguish expandable YAML values from literal data before changing the
service environment. Inspect that environment without disclosing values; warnings
do not validate credentials. Startup CLI/env selection is in the
[separate startup lookup](../reference/configuration.md#startup-only-cli-and-environment).

Changing a retained participating agent/node/record/workflow identity or durable
contract may require separately authorized adoption. Compilation, required-index
admission and readiness are not whole-history compatibility certification. Use
[state adoption](../runbook/state-adoption.md#choose-the-operation); do not let init,
previous slots, source approval or a restart stand in for consented reset or an
explicit external migration request. Prompt selection/custom guidance is explained
at [its actual composition owner](../architecture/prompts.md).
