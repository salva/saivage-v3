<img src="docs/public/brand/saivage-original.svg" alt="Saivage pixel-art logo" width="128" height="128">

# Saivage — Autonomous Software Development

Give Saivage an objective, constraints and acceptance criteria. Check the
accepted project brief, then explicitly authorize a Run. The team plans,
delegates, changes files in your target workspace, tests and corrects work.
Saivage keeps project records and conversation evidence under `.saivage/`.

Use the web control room to compare files, test results and reviews with the
brief. Intervene when a decision or missing input blocks progress, scope
changes or you need to stop work. You don't dispatch every task. Workflow
acceptance is not independent proof of correctness or a guarantee of completion.

**Use an externally isolated environment**, normally LXC. Saivage does not
supply isolation. Trusted agents can run commands, change Git state, use
external tools and spend provider credits. Evidence can be incomplete and
interruption or corruption can lose data.

**[Try the default project](docs/guides/getting-started.md)** — judge a Node
greeting program and its tests in a disposable directory. Or first read
**[how the team works](docs/overview.md)**.

## Start safely

1. Use Node `>=24 <25` (prefer the latest supported Node 24 LTS patch) and
   npm `>=10 <12`. In the Saivage source checkout, **not** the target,
   [install root and web dependencies](docs/guides/getting-started.md#before-you-begin)
   before running `npm run build`.
2. Initialize a separate new target with the fresh `classic-typed` default.
   Bundles ship no provider. [Configure all five routes and the fixed summary](docs/guides/configuration.md#wire-provider-routes-and-summary)
   and supply credentials privately. During an outage, retries can continue
   indefinitely, incurring repeated charges and growing evidence on disk.
   [Check the wait](docs/runbook/diagnosis.md#provider-unavailable-or-overloaded)
   before submitting more work.
3. [Start with the exact target and YAML](docs/guides/getting-started.md#start-and-check-readiness).
   Verify readiness, project identity and stopped runtime. Confine
   [browser access](docs/runbook/deployment.md#browser-access-across-namespaces)
   even in the auth-disabled trial. For bearer installations use
   [private browser setup](docs/runbook/deployment.md#browser-credential-setup);
   tokens belong in headers, never URLs.
4. Settle the brief, request Run separately and inspect the result.
   Project Stop leaves the server and Analyst available; later calls can
   still cost money. [Close the application separately](docs/runbook/runtime-control.md#project-stop-and-application-close).

## Choose your path

| You want to… | Start here |
| --- | --- |
| Try a first objective | [Fresh-project tutorial](docs/guides/getting-started.md) — prepare, explicitly Run, understand a result, end the trial |
| Understand autonomous development | [Overview](docs/overview.md) — delegation, configured review, correction and evidence-qualified completion |
| Follow work and assess outcomes | [Work tour](docs/guides/operating.md) — objective, results and evidence; [runbook decision map](docs/runbook/index.md) when control or diagnosis is needed |
| Configure a project | [Configuration tasks](docs/guides/configuration.md) and [exact field lookup](docs/reference/configuration.md) |
| Develop Saivage | [Developer guide](docs/guides/development.md) — trace owners, extend contracts and select checks |
| Change how development agents fix issues | [Issue-fix protocol](docs/development/issue-fix-protocol.md) — maintainer workflow for development agents, not runtime operator behavior |
| Retrieve an exact fact | [Reference map](docs/reference/index.md) and [agent navigation](docs/reference/agent-navigation.md) — requirements, procedures and source owners |

Read the [documentation site](https://salva.github.io/saivage-v3/) or the same
sources served at `/docs/` by a built running instance. For an authorized,
AI-assisted LXC installation, use [the standalone setup task](README-IF-YOU-ARE-AN-AI.md).
It does not authorize deployment merely by being opened.

## Documentation authorities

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

## Existing projects

Start with [the adoption decision](docs/runbook/state-adoption.md#choose-the-operation).
Init preserves existing configuration; it isn't a switch or upgrade. Old or
mixed state blocks startup. Reset destroys data, current-format repair isn't
migration, and external offline migration needs an explicit identified-project
request and full safeguards. Check [capability inputs](docs/runbook/state-adoption.md#current-agent-capability-input-cutover),
[conversation](docs/runbook/state-adoption.md#current-conversation-cutover),
[card history](docs/runbook/state-adoption.md#current-card-history-cutover)
and [historical cutovers](docs/runbook/state-adoption.md#historical-adoption-notes).

[Current-node guidance](docs/architecture/prompts.md#convergence-within-existing-role-decisions)
distinguishes result submission from acceptance. [Installed adoption](docs/architecture/prompts.md#loaded-configuration-and-installed-adoption)
requires separate [stopped reconciliation](docs/runbook/state-adoption.md#selected-configuration-and-prompts)
and a fresh process. Missing results don't justify replay. For uncertain
Saivage-owned durable publication, [stop before any follow-up](docs/runbook/diagnosis.md#publication-uncertainty).

## Optional choices

- [Choose before fresh init](docs/guides/configuration.md#choose-a-fresh-profile):
  `classic` simplifies leaves; [paad-typed](src/config/system-templates/paad-typed/README.md)
  and [newloop](src/config/system-templates/newloop/README.md) adapt guidance
  on the unextended typed base. [newloop2](src/config/system-templates/newloop2/README.md)
  adds explicit challenge and debt review. [lean](src/config/system-templates/lean/README.md)
  separates design and delivery reviews; Manager delegates instead of Planner.
  These choices don't guarantee quality. Check [direct grants](docs/reference/configuration.md#direct-object-capabilities)
  and the default and Lean [on-demand root review setting](docs/reference/configuration.md#agents).
- Only `classic-git` enables native Git. [Commission a clean repository](docs/guides/configuration.md#commission-native-git)
  explicitly; global source writes require stopped, clean commissioned
  delivery. [Policy declarations](docs/reference/configuration.md#native-git-policy-declarations)
  don't authorize deployment.
- [Observed source preparation](docs/runbook/observed-collections.md) creates
  configuration and units, not indexes. Watcher adoption is separate; coverage
  can be uneven and originals remain authoritative.
- [JS/typed-TS/Python quality checks](docs/reference/configuration.md#quality-actions)
  need pinned native tools. Optional agent calls accept only `{}` within
  bound scope and cannot publish records. An action's
  [`output_record`](docs/guides/configuration.md#add-an-action-before-acceptance)
  distinguishes stdout from returned text; neither proves acceptance.
- Preview [work reclamation](docs/runbook/work-gc.md) before separately
  authorizing irreversible deletion under server maintenance or offline
  exclusion. Each call selects afresh only on reached live `done` or `cancelled`
  cards, including `project`. Global work stays. Broken receipts, history-only
  references or excluded shell text can leave needed files unprotected.
  Neither retention nor reclamation is guaranteed; transport loss doesn't
  establish effects. GC isn't startup cleanup or repair.
- [Brand assets](docs/brand.md) include all six logo/badge pairs and usage
  [for projects made with Saivage](docs/brand.md#for-projects-made-with-saivage).

## Choose validation

Install both root and web dependencies first. The issue-team default is exact tests
or named focused groups for affected owners and consumers, with broader checks when
uncovered risk or a current requirement warrants them. [Select a profile](docs/validation.md#select-a-profile)
for prerequisites, coverage and CI interpretation, or check
[when to reuse results](docs/validation.md#economical-selection-and-reuse).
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
| `npm run validate:release` | Local release composition: typecheck, full build, backend non-E2E, compiled quality, backend E2E, operator smoke, docs |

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
The [inbound Analyst listener](docs/runbook/mcp.md#configure-the-inbound-listener)
has its own startup address and bearer, separate from operator `--host`.
