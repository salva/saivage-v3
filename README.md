<img src="docs/public/brand/saivage-original.svg" alt="Saivage pixel-art logo" width="128" height="128">

# Saivage — Autonomous Software Development

The original is Saivage's default identity. All six logo/badge pairs are available
in [Brand assets](docs/brand.md), including usage [for projects made with Saivage](docs/brand.md#for-projects-made-with-saivage).

The opt-in `classic-git` profile requires explicit clean-repository commissioning.
Its source-file admission is fail-closed:
global source writes require stopped, clean commissioned delivery; OFF profiles
retain existing behavior. See [policy declarations](docs/reference/configuration.md#native-git-policy-declarations).

Synthetic provisioning example (choose actual project values, do not copy these
as an existing project's policy):

```bash
saivage init --profile classic-git --git-delivery-branch main \
  --git-private-ref-namespace refs/saivage/example \
  --git-source-roots '["."]' --git-excluded-paths '[".git",".saivage"]'
```

The delivery branch must be attached and clean, with the exact private ref absent.
Init leaves that checkout selected and starts no Run. A preauthored complete ON
configuration is also accepted and preserved; supplied CLI values must match it.
See [validation](docs/validation.md) for functional constituent qualification and
known aggregate/security limits; source delivery is not deployment authorization.

Give Saivage an objective, constraints and acceptance criteria, then explicitly
start a Run. The Planner designs the work. In `lean`, a Manager delegates and
sequences it; elsewhere the Planner also does that job. Executors implement,
investigate and test, and configured Reviewers assess evidence. Parents coordinate
correction. The team can change tactics or
work order without dropping unfinished obligations. Material changes to the
objective or binding acceptance criteria still need the owner's decision.

After an interrupted project operation, a missing result does not tell you
what took effect. Authorized inspection can include the affected destination itself.
The team credits verified progress and tackles only the safe, authorized remainder
without replaying the call. Uncertain Saivage-owned durable publication is
different: the affected owner or process stops before any follow-up.
Existing projects need [separate prompt adoption](docs/runbook/state-adoption.md#selected-configuration-and-prompts).

Fresh `classic-typed` and `lean` projects give the root Reviewer a guide to finding evidence
on demand instead of listing every descendant. Review still covers the whole
brief and subtree, with the same freshness and completion checks. See the
[agent setting](docs/reference/configuration.md#agents) and
[adoption for existing projects](docs/runbook/state-adoption.md#selected-configuration-and-prompts).

Workflows can also use non-LLM actions for finite commands. Output-capable actions
can publish factual reports through the ordinary record owner using
[`output_record`](docs/guides/configuration.md); command stdout and returned text
retain distinct provenance, not automatic acceptance of the work.

All seven profiles (`classic`, `classic-typed`, `paad-typed`, `classic-git`, `newloop`, `newloop2`, `lean`)
use [configured direct-object grants](docs/reference/configuration.md#direct-object-capabilities)
with `capabilities.format_version: 3`. Planner and Analyst no longer have a
sibling reorder tool. The current tree still follows the committed order, omitting
tombstones, and the parent still chooses eligible work explicitly. For existing
YAML and external Analyst launch inputs, see
[capability input adoption](docs/runbook/state-adoption.md#current-agent-capability-input-cutover).
Defaults give Planner self status and immediate-child briefs. Parents maintain
readable current assignments with task-appropriate structure, preserving full
scope and acceptance; activation direction supplies the immediate work delta,
not replacement requirements. Children propose
requirement changes through BLOCKED, parents amend the same inactive child without
weakening upstream obligations, and root decisions reach Analyst/operator. Custom
scopes may deliberately differ, including self bootstrap drafts. Graph choices and
native/evidence gates remain intact. Workflow7 additionally ties freshness-review
promotion to the reviewed card's accepted bootstrap and refuses simultaneous
bootstrap acceptance under an older review; legitimate self authorship remains
available through ordinary nonterminal acceptance and fresh review. The earlier
capabilities1/workflow7 and accepted-record6/conversation13 input and state boundaries
are recorded in the [historical adoption notes](docs/runbook/state-adoption.md#historical-adoption-notes);
record-head3 was unchanged. For the separate, current conversation format 15
requirement, see [current conversation adoption](docs/runbook/state-adoption.md#current-conversation-cutover).
Optional `show_once` and tool `guidance` need no conversion of valid prior
format-15 state, but older readers at 15 can reject new writes.
For current immutable card history format 8, see
[current card history adoption](docs/runbook/state-adoption.md#current-card-history-cutover).
Old or mixed selections remain a stopped blocker; installed applicability is unknown.
Explicit [JS/typed-TS/Python quality actions](docs/reference/configuration.md#quality-actions)
require preprovisioned pinned native tools; they are not enabled by default.
Optional per-agent quality tools use the same engines with strict empty requests
and operator-bound scope; they do not accept records or inherit action publication.

The goal is convergence from direction to useful coherent deliverables satisfying
the objective, not activity volume or continual human dispatch. Use the web control
room to understand results or intervene when needed. Reduced supervision is an aim,
not a guarantee of unattended success.
Shipped [current-node handoff guidance](docs/architecture/prompts.md#convergence-within-existing-role-decisions)
distinguishes explicit result submission from readiness prose and downstream
acceptance. It changes no runtime gate and does not hot-update installed prompts;
[installed adoption](docs/architecture/prompts.md#loaded-configuration-and-installed-adoption)
is a separate authorized operation.

Agents can edit files, run commands, use configured external tools and spend
provider credits. Deploy inside an **externally isolated environment**, normally
LXC: Saivage does not supply the isolation. Review and retained evidence help you
judge results; they do not guarantee correct delivery, complete recording or no
data loss. See [how the work model fits together](docs/overview.md).

## Choose your path

Optional [observed source preparation](docs/runbook/observed-collections.md) emits
configuration and units for native automatic code/docs/skill observation. Adoption
is separate from source installation; native embeddings are uneven and originals
remain authoritative. Preparation does not walk sources or create indexes.
After explicit adoption, agents can discover logical views with
`list_observed_collections`, query useful references with
`query_observed_collections`, then read originals. Native watchers maintain these
observations without agent refresh commands; missing/stale search is not a
completeness verdict or an indexing chore.

| You want to… | Start here |
| --- | --- |
| Try a first objective | [Fresh-project tutorial](docs/guides/getting-started.md) — prepare, explicitly Run, understand a result, end the trial |
| Understand autonomous development | [Overview](docs/overview.md) — delegation, configured review, correction and evidence-qualified completion |
| Follow work and assess outcomes | [Work tour](docs/guides/operating.md) — objective, results and evidence; [runbook decision map](docs/runbook/index.md) when control or diagnosis is needed |
| Develop Saivage | [Developer guide](docs/guides/development.md) — trace owners, extend contracts and select checks |
| Change how development agents fix issues | [Issue-fix protocol](docs/development/issue-fix-protocol.md) — maintainer workflow for development agents, not runtime operator behavior |
| Retrieve an exact fact | [Reference map](docs/reference/index.md) and [agent navigation](docs/reference/agent-navigation.md) — requirements, procedures and source owners |

Read the [documentation site](https://salva.github.io/saivage-v3/) or the same
sources served at `/docs/` by a built running instance. For an authorized,
AI-assisted LXC installation, use [the standalone setup task](README-IF-YOU-ARE-AN-AI.md).
It does not authorize deployment merely by being opened.

Download the pixel-art logos and “Made with Saivage” badges from [Brand assets](docs/brand.md).

## Start safely

Use Node `>=24 <25` and npm `>=10 <12`; prefer the latest supported Node 24 LTS
patch. Build from the Saivage source checkout, not the managed target:

```bash
npm ci
npm --prefix web ci
npm run build
```

Then follow the [tutorial](docs/guides/getting-started.md) in a disposable target
inside the isolated deployment. It separates these decisions:

1. **Initialize** from the disposable target directory with `"$SAIVAGE_BIN" init`.
   As in the tutorial, set `SAIVAGE_BIN` to the absolute guest path to
   `bin/saivage.js` in the built checkout. The default is `classic-typed`;
   explicit `classic` remains available, while
   [paad-typed](src/config/system-templates/paad-typed/README.md) and
   [newloop](src/config/system-templates/newloop/README.md) share the same typed
   base without the default's `resolve_workspace_url` grants for Planner, Executor
   and Reviewer. Existing materialized configurations are not updated by this
   source change. Newloop foregrounds critical intent examination, design,
   progressive planning, delivery and evidence-grounded assessment for code **or
    other assets**, without adding stages or gates. PAAD and newloop retain
    separate original adaptations; these are not an exhaustive comparison with
    the current default. This is source guidance, not proof of model compliance or improved output quality.

   Choose [lean](src/config/system-templates/lean/README.md) with
   `"$SAIVAGE_BIN" init --profile lean` on a fresh target (native Git OFF).
   It separates design review from final acceptance on projects and goals,
   but gives each leaf a single execution node. Seven agents share five routes.

   Opt in to [newloop2](src/config/system-templates/newloop2/README.md) with
   `"$SAIVAGE_BIN" init --profile newloop2` on a fresh target. It adds explicit
   alignment, integrated acceptance and debt review, with whole-objective
   reconciliation at the root. A goal can return a reviewed candidate to delivery
   for outstanding authorized incorporation before DONE; the root has no such
   return. Native Git remains OFF and shared capabilities are unchanged. These
   are review opportunities, not a quality guarantee.
   `classic-git` separately requires the explicit provisioning described above.
   Existing-config init preserves inputs; it is not a profile switch or upgrade.
   Later adoption requires [separately authorized stopped prompt reconciliation](docs/runbook/state-adoption.md#selected-configuration-and-prompts)
   and a fresh process, with whole-release identity/format assessment.
   An explicit `--profile` must match its retained template metadata. Fresh init
   compiles the selected source configuration and prompt overrides before writing
   configuration or copying bundle prompts, then reloads canonical inputs.
2. **Configure** providers, all required model routes and the fixed summarizer.
   Bundled templates ship no provider. Use the [configuration tasks](docs/guides/configuration.md)
   and [exact field lookup](docs/reference/configuration.md); keep credentials private.
   During a temporary outage, an admitted request can retry indefinitely,
   incur repeated charges and keep adding attempt evidence to disk.
   [Check the provider wait](docs/runbook/diagnosis.md#provider-unavailable-or-overloaded)
   before submitting more work.
3. **Start and inspect** readiness and the stopped project before authorizing work.
   Pin the [exact target and YAML](docs/guides/getting-started.md#start-and-check-readiness),
   choose the [guest-to-browser access path](docs/runbook/deployment.md#browser-access-across-namespaces),
   and, for bearer deployments, complete [private browser setup](docs/runbook/deployment.md#browser-credential-setup).
   Startup does not imply Run. The auth-disabled trial still requires deployment-owned
   confinement; bearer credentials belong in headers, never URLs.
4. **Supply the objective, then explicitly Run.** Project Stop contains project
   work but leaves the server, Analyst and optional inbound listener available.
   [Closing the application](docs/runbook/runtime-control.md#project-stop-and-application-close)
   is a different operation.

Optional direct access to the external Analyst MCP listener from a specific address
(for example a container address) is a startup choice with its own bearer, not operator
`--host`: see [inbound MCP](docs/runbook/mcp.md#configure-the-inbound-listener).

For retained state, do not use fresh init, reset or repair as a default upgrade
step. Start with [the adoption decision](docs/runbook/state-adoption.md#choose-the-operation).
Immutable card history format 7 is incompatible with the current format 8,
even for cards with no declared prerequisites.
Reset is destructive; exact current-format repair is not migration; external
offline migration requires an explicit identified-project request and its full gates.

## Documentation authorities

Preview [explicit work reclamation](docs/runbook/work-gc.md) before authorizing a
separate, irreversible delete. Each invocation selects afresh only from reached
live cards currently `done` or `cancelled`, including `project`. Other cards
and global work remain in accounted bytes and can leave a target shortfall.
GC uses current selections, not a history audit.
Advisory references can protect concrete files or subtrees in a specific card's
work area. Global stash and capture URLs add no advisory marks; GC excludes
those files regardless. Card
compaction horizons and operational, unfinished-execution and process-owner
protections apply independently. GC stops before selection if it cannot bound
a recognized operational dependency. Save receipt addresses are advisory:
each valid address can protect work independently, but a broken current
receipt alone may leave a needed file eligible for irreversible deletion.
Needed old files mentioned only by basename in prose, in excluded
shell syntax or in history can also disappear without changing canonical history.
Neither retention of every needed file nor reclamation is guaranteed. GC is not
startup cleanup or repair.
Collection uses paused/stopped server maintenance or confirmed offline lifecycle
exclusion. It has no elapsed deadline; cancellation is cooperative. Root package
dependencies pin the Node-24-compatible direct Undici transport used only for GC.
CLI progress and offline prompts use stderr; final stdout is one JSON response
after settlement/release. The paired API/client success contract is NDJSON progress
then one terminal result plus EOF; transport loss does not certify deletion effects.

| Owner | Exact responsibility |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Repository engineering, safety and storage policy |
| [System specification](docs/spec/system-specification.md) | Functional behavior and runtime/CLI/API contracts |
| [UI needs](docs/spec/operator-ui-needs.md) and [UI contracts](docs/spec/operator-ui-contracts.md) | Operator requirements and exact presentation |
| [System architecture](docs/architecture/system-architecture.md) | Ownership, dependency direction, flows and source-derived inventories |
| [Prompt handling](docs/architecture/prompts.md) | Selection, composition, retention and deliberate customization |
| [Runbook](docs/runbook/index.md) | Deployment, control, diagnosis, evidence and state-adoption procedures |
| [Durable format reference](docs/architecture/durable-format-changes.md) | Current source baseline and bounded historical change evidence, not installation compatibility certification |

Guides teach tasks; they do not replace these owners. Public docs are not
automatically injected into runtime agents. Source edits alone do not update
materialized prompts or authorize installed-state adoption.

## Choose validation

Install both root and web dependencies first. The issue-team default is exact tests
or named focused groups for affected owners and consumers, with broader checks when
uncovered risk or a current requirement warrants them. [Validation](docs/validation.md#economical-selection-and-reuse)
owns selection, reuse, coverage, prerequisites, specialized recipes and CI interpretation.
Complete `npm test` includes native quality tests and needs a matching build and
[isolated native prerequisites](docs/validation.md#isolated-native-quality-prerequisites).

Package Jest commands pass `--no-compilation-cache` directly to Node to improve
ESM lifetime/headroom, qualified on Node 24.22.0. Use package commands for equivalent
focused execution. This disables V8's in-process compilation cache, not Node's disk
compile cache or Jest's transform cache; it is not a production runtime flag.

| Command | Select for |
| --- | --- |
| `npm run test:focus:storage -- --runInBand` | Example focused ordinary backend set; also choose execution, interfaces, configuration or tooling |
| `npm run test:focus -- --selectProjects storage execution --maxWorkers=2` | Multiple focused sets; not complete `npm test` |
| `npm run validate:docs` | Documentation build, contract/parity/link/source/cadence checks and selected API Jest; no complete backend or UI suite |
| `npm run validate:routine` | Backend typecheck, export/persistence guards, architecture Jest and docs; not lint or full backend Jest |
| `npm run validate:ui-smoke` | Standalone cockpit Vitest followed by selected operator specs in Chromium |
| `npm run validate:ui` | Web typecheck, complete web Vitest (cockpit included once) and the same selected Chromium specs |
| `npm run validate:release` | Local release composition: typecheck, full build, backend non-E2E and E2E, operator smoke, docs |

Docs and routine verification freshly emit a temporary observer to materialize
registered-template declarations; neither needs a preexisting `dist` or full build.
That emission is not full type checking, which remains separately owned by
`typecheck` and included in the routine profile.

Release success does **not** replace the separate `npm run audit:security`
high/critical gate. `npm run lint` and `npm run deps:review` have their own
[coverage and applicability](docs/validation.md#select-a-profile).
Local results do not establish exact-SHA CI success, provider behavior or deployment
readiness. Validation grants no live restart, Run, reset or migration permission.
## Scoped MCP services

Outbound MCP services have a controller-card anchor and card/subtree audience,
independent generic operation grants, and application lifetime. Parent adoption
after child return preserves the live connection. Card termination/deletion and
project Stop do **not** clean them up: explicitly stop/unregister or close the
application. The System MCP view is manual observation, not a topology editor.
See the [MCP runbook](docs/runbook/mcp.md) and
[operator contracts](docs/spec/operator-ui-contracts.md#configured-mcp-presentation).
