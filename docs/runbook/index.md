---
pageClass: task-map runbook-map
---

# Operator runbook

## Choose the safe next task

Coming back to a running project? [Find current work and catch up](../guides/operating.md#orient-in-the-cockpit).
If a result looks wrong, [check what the team actually tested](../guides/operating.md#start-with-the-work-and-outcome)
before starting anything.

**Unknown Saivage publication, move, truncation, durability or lock release?
[Stop immediately](./diagnosis.md#publication-uncertainty).** This overrides
every procedure, even safety Stop. No further read, inspection, logging,
report, effect, retry, replay, reconciliation, rollback, cleanup or release.

### Setup and access

- **First project?** [Specify and build an attendance counter](../guides/getting-started.md)
  or [build and install a release](./deployment.md#build-and-install).
- **Already installed?** [Identify the service and project](./deployment.md#identify-the-deployment-boundary).
  Connect through the [private browser path](./deployment.md#browser-access-across-namespaces).
  If the server is down, [check Start inputs](./deployment.md#start-inputs)
  before bringing it up. Startup leaves execution stopped.

### Control project or server

- [Publish a project notice](./runtime-control.md#publish-a-project-notice)
  with operator access. Use nonsecret text up to 1,024 UTF-16 units.
  This starts no work; don't repeat an unconfirmed send.
- [Pause future provider calls or Resume the same Run](./runtime-control.md#run-and-pause).
  A command can keep running during Pause.
- [End project work or close the application](./runtime-control.md#project-stop-and-application-close).
  Project Stop leaves the Analyst and listeners available.
- [Replace the server](./runtime-control.md#confirmed-server-restart) with
  bearer authentication and confirmation. Check the new boot separately.
- If CLI control fails, [identify the lock owner](./runtime-control.md#five-ownership-outcomes).
  Don't take over the lock.

### Symptoms and evidence

- **No readiness** → [trace startup](./diagnosis.md#startup-does-not-reach-readiness).
  **UI opens but data won't load** → [check access](./diagnosis.md#unauthorized-ui-or-api).
- **Waiting** → [check for billable retries](./diagnosis.md#provider-unavailable-or-overloaded).
  **Request too large or lost context** → [identify which request failed](./diagnosis.md#compaction-and-context-capacity).
- **No result** → [find the matching record, command or receipt](./evidence.md#choose-the-evidence-surface).
  **Interrupted, BLOCKED or FAILED** → [decide who can continue](./runtime-control.md#decide-who-can-continue).
  The [optional Analyst guidance](./analyst-recovery.md) is for the agent.

### Optional integrations

- [Connect an external client to the Analyst](./mcp.md#external-client-to-analyst)
  or [let Saivage call a peer](./mcp.md#saivage-tools-to-configured-mcp-servers).
  The two directions have different credentials and grants.
- [Search approved source roots](./observed-collections.md) and check the
  watcher against an original before relying on its results.
- [Enable qualified native checks](../guides/configuration.md#opt-in-to-native-quality-evidence)
  and [interpret their coverage](./evidence.md#quality-evidence).

### State and loss decisions

- **Changing inputs or release?** [Take the right target offline](./deployment.md#offline-exclusion-and-complete-backups)
  and [compare the installed contracts](./state-adoption.md#choose-the-operation).
  A configuration edit isn't a live reload.
- **Damaged current data?** [Inspect one repair target](./state-adoption.md#current-format-repair).
  Repair can't convert incompatible data. [External migration](./state-adoption.md#explicit-external-offline-migration)
  needs an explicit owner request; [reset](./state-adoption.md#destructive-reset)
  destroys history and requires separate loss consent.
- **Short of space?** [Preview work GC](./work-gc.md#preview-first-delete-separately).
  It has its own live hold or offline exclusion. A separately authorized
  delete selects afresh and can irreversibly remove needed files.

## Common prerequisites

Two installations can show the same project name. Match the actual root,
service or foreground process, release and selected configuration before
acting. Public docs and health checks don't establish protected access.
Use [private credentials](./deployment.md#authentication-and-public-docs);
keep tokens out of URLs. Never copy provider configuration, secrets or
transcripts into reports.

For repair, reset and migration, exclude writers and preserve a successful
complete stopped backup. A stopped service alone doesn't prevent a restart.
The [format reference](../architecture/durable-format-changes.md) describes
source, not installed compatibility. Never scan for or adopt orphan files.

## Command and location reference

Use the identified release from the exact project root. [Command selection](../reference/configuration.md#command-specific-input-selection)
differs: controls and `gc-work` search ancestors, init, repair and reset
use the exact working directory, and Start can select explicit paths.

- **Fresh only:** `saivage init` defaults to `lean` (native Git off).
  `saivage init --profile classic-typed` selects staged workflows without native Git.
  [Choose a fresh profile](../guides/configuration.md#choose-a-fresh-profile)
  before init; `classic-git` needs [four provisioning options and a clean repository](../guides/configuration.md#commission-native-git).
  With existing configuration, init preserves YAML, prompts and marker.
  An explicit profile must still be registered and match the marker.
  To change inputs use [stopped reconciliation](./state-adoption.md#selected-configuration-and-prompts).
- **Server:** `saivage start --project-root <absolute-root> --config <absolute-yaml> --host <host> --port <port>`.
  Default YAML: `.saivage/saivage.yaml`. Public: `/health`, `/health/ready`,
  `/` and `/docs/` (`/docs` redirects).
- **Control:** `saivage status`, `saivage pause`, `saivage resume`, `saivage stop`,
  confirmed bearer-only `saivage restart_server`.
- **Space:** `saivage gc-work --dry-run`; `saivage gc-work --list-files`
  is [offline only](./work-gc.md#list-selected-files-offline).
- **Reset boundary:** `.saivage/cards`, `.saivage/agents`, `.saivage/logs`,
  `.saivage/work`. The lifecycle lock `.saivage/locks/runtime.lock` is separate.
