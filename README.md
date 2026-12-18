<img src="docs/public/brand/saivage-original.svg" alt="Saivage pixel-art logo" width="128" height="128">

# Saivage — Autonomous Software Development

Saivage is an AI team that works in your project directory. Agree on a brief
with the Analyst and request a Run. The team can split up the work, edit files,
run tests and correct defects. You judge the result against the brief.

**[Try it on a two-file greeting program](docs/guides/getting-started.md)**
or [see how a passing test can miss a defect](docs/overview.md).

Provide external isolation, normally an LXC container. Saivage supplies none:
agents can run commands even as root and use reachable resources. No model
service is included. Even Analyst chat can cost money, and
[provider retries](docs/runbook/diagnosis.md#provider-unavailable-or-overloaded)
can continue indefinitely.

## Choose your path

Read the [documentation site](https://salva.github.io/saivage-v3/) or open
`/docs/` on a running instance.

- **Install or configure:** use the [standalone AI-assisted LXC setup](README-IF-YOU-ARE-AN-AI.md)
  or [configure a workflow, models and tools](docs/guides/configuration.md).
  [Connecting external tools and exposing the Analyst](docs/runbook/mcp.md)
  are different directions of access.
- **Operate:** [follow a result](docs/guides/operating.md).
  Project Stop leaves the server and Analyst available;
  [close the application separately](docs/runbook/runtime-control.md#project-stop-and-application-close).
- **Maintain an existing project:** [choose how to adopt changes](docs/runbook/state-adoption.md#choose-the-operation).
  Init isn't an upgrade. Interruption or corruption can lose data. If a save
  has an [unknown outcome](docs/runbook/diagnosis.md#publication-uncertainty),
  stop before any follow-up. [Preview work reclamation](docs/runbook/work-gc.md)
  before deciding on irreversible deletion: even needed files can be lost.
- **Contribute:** [trace and change the source](docs/guides/development.md),
  [choose checks](#choose-validation) or consult the
  [maintainer issue-fix protocol](docs/development/issue-fix-protocol.md).
  For projects made with Saivage, [choose a badge](docs/brand.md#for-projects-made-with-saivage).

## Documentation authorities

Use the [reference](docs/reference/index.md) for lookups or
[find the responsible source by question](docs/reference/agent-navigation.md).

| Owner | Responsibility |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Repository engineering, safety and storage policy |
| [System specification](docs/spec/system-specification.md) | Behavior and runtime, CLI and API contracts |
| [UI needs](docs/spec/operator-ui-needs.md) and [UI contracts](docs/spec/operator-ui-contracts.md) | Operator requirements and exact presentation |
| [System architecture](docs/architecture/system-architecture.md) | Ownership, dependency direction, flows and source-derived inventories |
| [Prompt handling](docs/architecture/prompts.md) | Selection, composition, retention and customization |
| [Runbook](docs/runbook/index.md) | Deployment, control, diagnosis, evidence and state adoption |
| [Durable formats](docs/architecture/durable-format-changes.md) | Source contracts and historical changes, not installed compatibility |
| [Validation](docs/validation.md) | Prerequisites, exact coverage and CI interpretation |

## Choose validation

In the source checkout use Node 24 and npm 10 or 11. Run `npm ci` and
`npm --prefix web ci` with optional dependencies. Start with
[focused checks for affected code](docs/validation.md#select-focused-owners-first).
Check [profile prerequisites](docs/validation.md#select-a-profile) first,
including Chromium for browser checks and
[isolated native tools](docs/validation.md#isolated-native-quality-prerequisites)
for complete `npm test` and release validation.

| Command | Use when you need |
| --- | --- |
| `npm run build` | Compiled server, prompts, docs and UI with composition and serving checks |
| `npm run validate:docs` | Documentation verification without a prior build |
| `npm run validate:routine` | Backend typecheck, export and persistence guards, architecture tests and docs |
| `npm run validate:ui-smoke` | Cockpit and selected browser tests |
| `npm run validate:ui` | Web typecheck and full web unit suite plus selected browser tests |
| `npm run validate:release` | Local typecheck, build, backend tests including E2E, compiled quality checks, operator smoke and docs |
| `npm run audit:security` | Separate high/critical security gate, not included in release validation |

Local success doesn't establish CI success for a commit or verify a deployment.
