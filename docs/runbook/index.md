---
pageClass: task-map runbook-map
---

# Operator runbook

## Choose the safe next task

Just following a Run? Start with the [work tour](../guides/operating.md#start-with-the-work-and-outcome)
or [overview](../overview.md). Use these procedures when a specific operation
or problem needs attention, not as a checklist for every turn.

**Unknown Saivage publication, move or truncation? [Stop immediately](./state-adoption.md#stop-on-uncertainty).**
This overrides every route: no follow-up read, write, inspection, logging,
retry, rollback, replay, reconciliation, cleanup or release.

Otherwise check [common prerequisites](#common-prerequisites), then choose
[setup](#setup-and-access), [control](#control-project-or-server),
[diagnosis](#symptoms-and-evidence), [integrations](#optional-integrations)
or [offline and loss decisions](#state-and-loss-decisions).

### Setup and access

- [Try a fresh isolated target](../guides/getting-started.md). Init, provider
  setup, server start, objective and Run are distinct.
- [Identify the deployment](./deployment.md#identify-the-deployment-boundary),
  [build and install](./deployment.md#build-and-install), then
  [select Start inputs](./deployment.md#start-inputs). Verify release, project,
  owner, isolation and [private browser access](./deployment.md#browser-credential-setup).
- [Configure routes, workflows, records or prompts](../guides/configuration.md).
  Existing inputs need [stopped reconciliation](./state-adoption.md#selected-configuration-and-prompts),
  not live reload or implicit identity upgrades.

### Control project or server

- [Check ownership](./runtime-control.md#five-ownership-outcomes). Only a verified
  live owner permits delegation. No automatic [abandoned-lock removal](./runtime-control.md#abandoned-locks).
- [Choose Run, Pause, Resume or Stop](./runtime-control.md#choose-the-control).
  Pause gates providers; Resume continues the same Run. Stop contains card
  work, not the [server and listeners](./runtime-control.md#project-stop-and-application-close).
- [Replace the server](./runtime-control.md#confirmed-server-restart) only with
  separate bearer-authenticated confirmation. Acknowledgement is not boot proof.

### Symptoms and evidence

- [Diagnose](./diagnosis.md) a [startup](./diagnosis.md#startup-does-not-reach-readiness),
  [API](./diagnosis.md#unauthorized-ui-or-api), [provider](./diagnosis.md#provider-unavailable-or-overloaded)
  or [context](./diagnosis.md#compaction-and-context-capacity) failure.
  Keep unknowns explicit; no blind retry or reset.
- [Inspect records, instructions, executions, output or images](./evidence.md#choose-the-evidence-surface).
  Current observations, retained provenance and provider perception differ.
- For interrupted or failed work, use the [optional Analyst recovery skill](./analyst-recovery.md)
  for authorized correction or precise escalation, not automatic provisioning
  or replay. A [diagnosed failed-root incident](./runtime-control.md#reopen-a-failed-root-then-explicitly-run)
  requires stopped checks and separate submissions.

### Optional integrations

- [External client to Analyst](./mcp.md#external-client-to-analyst): startup
  flags, concrete host (default loopback), independent secret and project handshake.
- [Saivage to an MCP peer](./mcp.md#saivage-tools-to-configured-mcp-servers):
  check native Git, YAML and dynamic definitions before setup. Grants and
  discovered identities are separate.
- [Observe approved source roots](./observed-collections.md#select-and-qualify-a-native-build):
  qualify and prepare offline. Separate adoption starts native watchers;
  no manual indexing or universal embedding coverage.
- [Read quality evidence](./evidence.md#quality-evidence) before trusting counts.
  [Qualification](../reference/quality-tool-qualification.md) and
  [opt-in configuration](../guides/configuration.md#opt-in-to-native-quality-evidence)
  precede use. Invocation never installs tools.

### State and loss decisions

- [Preview work GC](./work-gc.md#preview-first-delete-separately) under its
  own online hold or missing-lock offline exclusion. Preview needs no backup.
  Separate irreversible delete selects afresh only on reached live `done` or
  `cancelled` cards, including `project`. Global work and other cards stay;
  targets can fall short. Needed old, history-only or shell-only files can be lost.
- [Repair current-format damage](./state-adoption.md#current-format-repair)
  only after stopped exclusion and a fresh complete backup. Require an exact
  target, report and typed consent for effects.
- [Resolve unknown or incompatible contracts and identities](./state-adoption.md#choose-the-operation)
  while stopped. Repair cannot convert them.
- [Reset four generated roots](./state-adoption.md#destructive-reset) only with
  concrete history-loss consent and a complete stopped backup.
- [Migrate externally offline](./state-adoption.md#explicit-external-offline-migration)
  only on explicit owner request for the identified project. Require an
  independent complete candidate, fidelity assessment and strict validation.

## Common prerequisites

* Identify exact project, service/process, release, selected inputs and operation
  authorization. Historical deployment notes do not identify today's owner or grant
  permission. [Deployment boundaries](./deployment.md#identify-the-deployment-boundary)
  separate target/release/container/network responsibilities.
* Preserve external authentication and outbound confidentiality. No tokens in URLs,
  no provider-config/credential/transcript dumps, no assumption the public UI/docs
  grants protected API access. [Authentication](./deployment.md#authentication-and-public-docs)
  supplies private browser setup despite the UI's no-login boundary.
* Repair, reset and migration require positive owner exclusion and a successful complete preserved
  backup, not just a stopped unit or an existing archive. Follow
  [offline prerequisites](./deployment.md#offline-exclusion-and-complete-backups),
  then the selected procedure's additional consent/effect rules.
* Runtime accepts only its exact current contracts. The
  [durable format reference](../architecture/durable-format-changes.md) is source
  evidence, not installation inventory, whole-project compatibility or adoption consent.
  Harmless noncanonical files stay ignored; never scan/clean/adopt orphans.

See [system requirements](../spec/system-specification.md),
[operator contracts](../spec/operator-ui-contracts.md),
[architecture](../architecture/system-architecture.md) and project policy in
[AGENTS.md](https://github.com/salva/saivage-v3/blob/HEAD/AGENTS.md).

## Command and location reference

Run target-local commands from the exact project root with the identified release.

- **Fresh, native Git OFF:** `saivage init` defaults to `classic-typed`.
  `--profile` also selects `classic`, `paad-typed`, `newloop`, `newloop2` or `lean`.
- **Fresh, native Git ON:** `saivage init --profile classic-git` requires all
  four [provisioning options and clean-repository commissioning](../guides/configuration.md#commission-native-git).
- **Server:** check [authentication and Start prerequisites](./deployment.md#start-inputs)
  first. `saivage start` takes `--project-root <absolute-root>`,
  `--config <absolute-yaml>`, `--host <host>` and `--port <port>`.
- **Controls:** `saivage status`, `saivage pause`, `saivage resume`, `saivage stop`;
  `saivage restart_server` requires bearer mode and confirmation.
- **Work:** follow [preview gates](./work-gc.md#preview-first-delete-separately)
  for `saivage gc-work --dry-run`; `saivage gc-work --list-files` is
  [offline only](./work-gc.md#list-selected-files-offline).
- **Public:** `/health`, `/health/ready`, `/` and `/docs/` (`/docs` redirects).
- **Inputs and exclusion:** default `.saivage/saivage.yaml`; lifecycle lock
  `.saivage/locks/runtime.lock` is not reset-owned.
- **Reset-owned roots:** `.saivage/cards`, `.saivage/agents`, `.saivage/logs`, `.saivage/work`.

The [command-selection matrix](../reference/configuration.md#command-specific-input-selection)
distinguishes Start, exact-cwd offline commands and ancestor-selected controls.
Newloop shares the typed graphs but not the default `classic-typed` resolver
grants. Its intent-to-delivery guidance for code or other assets is not a new
runtime phase or measured model-quality guarantee.
Lean splits planning, design review, management and acceptance into four
sessions per project or goal. Existing-config init preserves YAML, prompts and marker; an explicit profile must
match retained metadata. It cannot switch profiles. Later adoption uses
[selected-input reconciliation](./state-adoption.md#selected-configuration-and-prompts)
with separate authorization, not another fresh-init command.
Do not execute repair/reset/migration from a quick reference: use their complete
procedures. Starting/restarting a server does not Run a project; an explicit Run
does not authorize deployment, repair or data loss.
