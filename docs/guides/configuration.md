# Configure an instance

**Fresh target:** choose the team's workflow before [trial initialization](getting-started.md).
Already initialized for the trial? [Wire the models](#wire-provider-routes-and-summary).

**Existing project:** the selected strict YAML (normally
`<target>/.saivage/saivage.yaml`) controls the instance. Unknown keys fail.
Init preserves existing YAML, prompts and marker; an explicit profile must match
`.saivage/config/template.json`, not guess a missing selection. Use
[stopped adoption](../runbook/state-adoption.md#selected-configuration-and-prompts),
not re-init. See the [field reference](../reference/configuration.md) for exact constraints.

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
  [separate commissioning](#commission-native-git), not the empty-directory trial.

All include nine types: project, goal, architecture, code, test, doc, data, research
and ops. Root review returns to Planner assessment except in `newloop2`
(Reviewer debt decision) and `lean` (Acceptance Reviewer decides). The
[exact graph table](../spec/system-specification.md#shipped-project-completion-and-profile-graphs)
shows the outcomes rather than relying on role names.

Newloop and PAAD are optional instruction policies, not measured model-quality
improvements. Newloop remains native-Git OFF and enables no optional quality tools.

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

All bundles start with `providers: {}`. In the trial target's generated
`.saivage/saivage.yaml`, **replace only the three top-level sections**
`providers`, `models` and `compaction` with this adapted excerpt, once each.
Keep `agents`, `analyst_agent`, `oversight`, `card_types` and all other sections.

Use the actual trusted Responses base URL, the service's exact model ID in
every position and verified context/output limits, not these synthetic values.
The model must support the requested temperatures, native tools including
`emit_result`, exclusive tool choice, images (or make the [text-only edit](#text-only-trial))
and the requested outputs with usable input left. Keep the environment
placeholder; supply its nonempty API key privately to the actual server process.
Never put credentials in commands, reports or shared output.

```yaml
providers:
  trial-provider:
    apiKey: ${TRIAL_PROVIDER_API_KEY}
    baseUrl: https://provider.example.invalid/v1
    models: [trial-model]
    capabilities:
      transportProtocol: openai-responses
      toolsMode: native
      exclusiveToolChoiceSupport: native
      imageInput: true
      contextWindowTokens: 400000
      maxOutputTokens: 65536

models:
  routes:
    analyst: { candidates: [trial-model], temperature: 0.7, max_tokens: 4096 }
    oversight: { candidates: [trial-model], temperature: 0.2, max_tokens: 4096 }
    planner: { candidates: [trial-model], temperature: 0.7, max_tokens: 4096 }
    reviewer: { candidates: [trial-model], temperature: 0.2, max_tokens: 4096 }
    executor: { candidates: [trial-model], temperature: 0.3, max_tokens: 8192 }
  profiles: {}
  equivalents: []
  failover: {}

compaction:
  enabled: true
  context_utilization_fraction: 0.8
  trigger_fraction: 0.9
  tail_fraction: 0.25
  snap: keep_straddler_verbatim
  summarizer_candidate: { provider: trial-provider, account: null, model: trial-model }
```

### Text-only trial

For a fresh text-only model set `imageInput: false` and remove this **entire**
list item from `agents.<name>.capabilities.grants` for `analyst`, `reviewer`
and `executor`, plus `design-reviewer` in Lean:

```yaml
- tools: [view_image]
  resources: [{kind: workspace}]
```

Keep unrelated grants. In a custom multi-tool grant remove only `view_image`
and keep valid resources for the remaining tools. Leave no empty `tools`
or orphan `resources`. Chat cannot carry images. Removing the tool does not
convert retained image history: later primary and summary requests containing
images still need compatible candidates.

### Check the wiring

1. Check all five route names and provider model membership. Verify output
   capacity for up to 8,192 tokens here and positive input after budgeting.
2. Check the fixed summary provider/account/model independently of route
   fallback. It must handle a 2,000-token output and any required images.
   `account: null` means implicit. Eligible named accounts displace it;
   omitting their model lists inherits provider eligibility.
3. Responses rejects a nonempty `authProfile` on account **or** provider,
   even with a key. An absent account key inherits the provider key; an empty
   one does not. This is checked at request setup. Startup binding checks local
   declarations, not credentials or remote support. See [account rules](../reference/configuration.md#providers-and-accounts)
   and [capability overrides](../reference/configuration.md#capability-object).

**Trial:** [return to Start and check readiness](getting-started.md#start-and-check-readiness).
The remaining options are not required.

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

Set `contextWindowTokens` and `maxOutputTokens` for the primary candidates
according to the service you actually use, and choose each route's `max_tokens`
within the output capacity of the candidates you intend to use. Check
`compaction.summarizer_candidate` separately: the fresh bundle selects exactly
`{ provider: openai, account: null, model: gpt-6.2-sol }`. If you keep that tuple,
the `openai` provider must list Sol and no named account there may serve Sol.
Even an account added for Astra inherits Sol if you omit its `models` list,
displacing the implicit account. Restrict that account to Astra or deliberately
configure a different exact summary tuple. The summarizer does not follow agent routes or
fallbacks. Verify its own context and output capacity for the fixed 2,000-token
output request and the configured utilization. See
[context budgets](#set-context-budgets-and-oversight).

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

For an authorized change, reconcile just the intended routes in the selected
configuration while the service is stopped. Preserve the other routes and
profiles. Use matching server and web assets and verify **Installed workflows**
after the separately authorized restart. Saving alone does not rebind agents.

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

`max_dimension` defaults1600; integer1..16384 or `"original"` is supported.
Original skips spatial reduction, not orientation, normalization or limits.
Ordinary `read`/stdout is text, not image inspection. The source must be one static
raster within32MiB/40million pixels; selected PNG≤16MiB and image-bearing wire≤32MiB.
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

For the generated default Executor, make **both** inserts. Append this item to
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

**Alternative:** for a workflow check without the tool grant or binding,
use this node execution excerpt. The exact registered ID includes a namespace
and dotted operation key.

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

Only for a separately authorized **fresh** target in a qualified clean Git
checkout, verify the attached delivery branch and absence of the exact private
ref. Review [native policy and repository limits](../reference/configuration.md#native-git-policy-declarations)
first. Substitute verified guest paths and actual project policy in this
synthetic example. It neither provisions Git nor grants permission to use it.

```bash
cd -- "/absolute/path/to/fresh-delivery" &&
  node "/absolute/path/to/saivage-v3/bin/saivage.js" init --profile classic-git \
  --git-delivery-branch main --git-private-ref-namespace refs/saivage/example \
  --git-source-roots '["."]' --git-excluded-paths '[".git",".saivage"]'
```

Supply all four values once. Both arrays contain literal paths, not globs;
explicit exclusions include `.git` and `.saivage`. Partial, duplicate or
OFF-profile options fail. Supplied values must match any preserved complete
ON policy exactly. The classic builder supplies squash, preservation and
review/correction bindings. Compilation alone does not commission a repository:
the lifecycle-held initializer does, leaving the delivery checkout selected
without a Run. Global source writes require stopped, clean commissioned
delivery. This is not a switch for retained projects or deployment consent.

## Observe sources

Optional [observed source definitions](../reference/configuration.md#optional-observed-source-inputs)
select logical code/docs/skill views. The [prepare/adopt procedure](../runbook/observed-collections.md)
generates private native deployment inputs without indexing or starting services.
Native watcher adoption is separate; lexical-only small-file coverage is valid,
and original-source inspection remains authoritative.

## Configure workflows and records

A card type declares permitted children, records and `workflow.format_version: 7`.
For retained explicit workflow2 inputs, follow the
[literal-key adoption boundary](../runbook/state-adoption.md#workflow3-literal-protection-keys),
not an automatic version rewrite.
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
UTF-8 without NUL,≤1MiB, copied without trimming/truncation or stderr fallback.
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

These are two coordinated **excerpts**, inserted into the same complete card type
and an agent work node; the selected agent needs matching self record `write` grants:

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

Only an absent head renders a starter into **Baseline0**. Existing heads, including
empty-after-discard, suppress it. Baseline0/draft0/empty draft cannot satisfy an
authored gate. `clean` is a separate entry operation, not rerendering. Initializer
hosts allow the five shown tokens and direct fragments, no bootstrap initializer,
nested include or general interpolation; `${NAME}` stays literal. Starters are data,
not runtime prompt authority or review approval. Full semantics:
[entry data and record initialization](../architecture/prompts.md#entry-data-and-record-initialization).

## Set context budgets and Oversight

The provider example shows default compaction fractions. Utilization determines
usable input after output allowance; trigger and tail are fractions of that usable
input, not dollars or exact retention promises. `tail_fraction≤trigger_fraction`.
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

This YAML excerpt defines **Saivage→tool-server** connections, not the inbound
Analyst listener:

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

Definitions do not grant agent tools. Select `mcp_server_control`, `mcp_tools` and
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

General prompt/tool/workflow/provider changes require new-process loading; editing
disk is not hot reload. Supported Analyst `reconfigure` operations (agent route,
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
