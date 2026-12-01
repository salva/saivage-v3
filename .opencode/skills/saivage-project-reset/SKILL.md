---
name: saivage-project-reset
description: 'Use ONLY for an explicitly requested destructive saivage reset of an identified Saivage v3-managed project. Require offline exclusion, a completed full stopped backup, and target-specific consent to irreversible generated-state loss. Generic cleanup, input preservation, and restart requests are not reset requests.'
---

# Destructive Saivage v3 project reset

Follow the [destructive reset runbook](../../../docs/runbook/state-adoption.md#destructive-reset)
to replace one explicitly named managed project's generated state with fresh
bootstrap state. Use the matching built CLI, not manual deletion. Keep the
project stopped after a reset-only request.

1. **Identify the target and authority.** Establish the exact canonical managed
   project root, its service and deployment, and the matching built release from
   current authorized context. Distinguish the managed project, the installed
   release and the source checkout; do not default to this checkout's wrapper.
   Stop if any required identity or authority is missing.
2. **Exclude writers and preserve a full backup.** Follow
   [offline exclusion and complete backups](../../../docs/runbook/deployment.md#offline-exclusion-and-complete-backups).
   Stop the exact service through its deployment owner as authorized, prevent
   automatic restart, and positively establish that no project owner or relevant
   descendant remains. Keep exclusion in force through reset. Successfully
   complete a fresh full stopped-project backup under `/home/salva/g/ml/tmp/`
   before input corrections or reset, and preserve it unchanged. An incomplete
   or unverified backup blocks. Keep it private; report its path and completion,
   not backup contents, credentials, provider configuration or transcripts.
3. **Confirm the exact loss.** Require explicit consent for this project's
   irreversible loss of cards and authored records/drafts, conversations and
   selected images, logs, work and captures under `.saivage/cards`,
   `.saivage/agents`, `.saivage/logs` and `.saivage/work`. A backup, incompatible
   state, release/deployment/update approval or repair approval does not grant
   reset consent. Reset does not authorize migration; use
   `saivage-format-migration` only on an explicit owner migration request.
4. **Treat an existing exact lifecycle lock as a blocker.** If the canonical
   `.saivage/locks/runtime.lock` exists or its absence cannot be established,
   stop the reset path. Use only the separately authorized
   [abandoned-lock procedure](../../../docs/runbook/runtime-control.md#abandoned-locks)
   with maintained exclusion and positive proof that no owner or relevant
   descendant remains. A stopped service or stale PID is insufficient. Refuse on
   uncertainty; use only the diagnostic-selected exact path, without inspecting
   or removing lock siblings.
5. **Resolve the actual offline inputs before invoking.** Establish that the
   canonical cwd `.saivage/saivage.yaml`, interpolation environment and selected
   prompt/workflow closure resolve equivalently to the intended service inputs
   for that release. Start flags and environment selectors do not carry over;
   even identical YAML bytes do not prove equivalence. If inputs diverge or
   equivalence is unestablished, stop for separately scoped stopped-input
   reconciliation after backup, as described in
   [offline command inputs](../../../docs/runbook/state-adoption.md#offline-command-inputs).
   Preserve configuration, credentials, project identity, operator inputs,
   prompt overrides, skills, instructions, and source/specs. Reset is not a
   configuration probe, input editor, source cleanup or history reconstruction.
   For native Git, establish clean explicit delivery and a separately configured
   unused private namespace before deletion. A collision blocks; follow
   [native Git initialization boundaries](../../../docs/runbook/state-adoption.md#native-git-initialization-boundaries),
   not an in-reset Git or configuration edit.
6. **Invoke the identified matching build from the exact project root.** Use
   `node /absolute/matching-release/bin/saivage.js reset` as shown in the runbook,
   substituting the established release path. Under its bound lifecycle lock,
   the CLI removes exactly the four consented trees wholesale, without selecting
   descendants, and bootstraps the fresh root, configured root participants and
   selected Analyst. The four trees bound deletion, not every effect: native
   bootstrap can commission a fresh private ref without removing the old one.
   Repair attic and lock siblings are outside the deletion scope; release of
   the CLI's own exact lock is part of the command.
7. **Wait for a confirmed successful exit before verifying.** `Project reset`
   is an intermediate line, not proof of success. The invocation still has to
   finish ownership checks, process settlement and exact lock release. If completion
   fails or is unestablished, stop without postcondition checks, retry or restore.
   Report only already-established effects and what is unknown; do not infer
   that deletion or bootstrap did not happen. Follow
   [stop on uncertainty](../../../docs/runbook/state-adoption.md#stop-on-uncertainty):
   publication uncertainty permits no follow-up inspection, logging, cleanup,
   rollback, replay, reconciliation or other operation.

Only after the entire invocation succeeds, verify the runbook's offline
postconditions: preserved outside inputs, the canonical fresh root, required
bootstrap selections (including conversations under `.saivage/agents` for the
selected Analyst), and release of the exact lock. Report the verified outcome
without exposing sensitive contents. Leave the project stopped for a reset-only
request. Starting the same build and checking it live, testing providers,
Run/resume and Analyst submissions each require authority covering the action;
do not reconfirm an action already explicitly covered.
