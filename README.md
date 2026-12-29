<img src="docs/public/brand/saivage-original.svg" alt="Saivage pixel-art logo" width="128" height="128">

# Saivage — Autonomous Software Development

Give Saivage a clear specification and start the project. Its AI team can
plan, implement, test, review and correct the software through to completion
with minimal supervision. You step in for decisions or blockers and inspect
the result instead of directing every task.

**The specification determines what counts as success.** At an event desk,
two different tickets give you two scans and two attendees. When someone
returns, a program that passed that test can report three people. Do you
want door traffic or attendance?

**[Build an attendance counter](docs/guides/getting-started.md)** or
[follow that decision through to the result](docs/overview.md). Outside
Saivage, write a specification for what to build and development guidelines
for how to build and verify it. A trusted external coding assistant helps
prepare the project from those documents. After startup, ask the built-in
Analyst to read both and record the assignment. Compare the latest accepted
brief with both originals. When you're ready to begin,
[ask the Analyst in a separate chat message to start the project](docs/guides/getting-started.md#start-this-task).

Fresh `saivage init` selects `lean`: the Planner proposes a design, the
Design Reviewer challenges it, and both verdicts go to the Manager. The
Manager sends rejected designs back for revision and coordinates work under
an approved design. If stale reasoning gets in the way, the Manager can
restart one agent's conversation on an inactive immediate child. This keeps
the history for inspection without reopening the card or starting work.
The Acceptance Reviewer judges delivery. Native Git is off.
[Choose `classic-typed` for staged work or `classic-git` for native Git](docs/guides/configuration.md#choose-a-fresh-profile)
before init. For retained work, [check adoption first](docs/runbook/state-adoption.md#selected-configuration-and-prompts).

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
- **Announce a change:** use [Project notice…](docs/runbook/runtime-control.md#publish-a-project-notice)
  for later model calls, including future sessions. Use operator access and
  nonsecret text (up to 1,024 UTF-16 units). Publication doesn't start work
  or prove delivery. Don't resend an unconfirmed notice.
- **Maintain an existing project:** [choose how to adopt changes](docs/runbook/state-adoption.md#choose-the-operation).
  This source requires [conversation format 17](docs/runbook/state-adoption.md#current-conversation-cutover)
  for every profile, even without conversation restarts. Keep older or mixed
  state stopped. Adoption needs an explicitly requested external offline
  migration or a separately consented destructive reset. Never downgrade the
  binary alone after writing format 17.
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
