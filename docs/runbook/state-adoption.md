# State adoption, repair and reset

## Choose the operation

**Unknown publication, move or truncation? [Stop immediately](#stop-on-uncertainty).**
Otherwise identify the project, selected inputs and exact source and target
releases. A failed startup, build, plan or backup authorizes no operation.

- **All contracts and identities match:** retain the state and follow
  [deployment](./deployment.md#identify-the-deployment-boundary). For an existing
  server, choose a [runtime control](./runtime-control.md#choose-the-control).
- **Only configuration or prompt text needs changing:** [reconcile stopped
  inputs](#selected-configuration-and-prompts), including [outside inputs](#outside-boundary-inputs)
  and [MCP definitions](#scoped-mcp-input-adoption). Verify the new process separately.
- **Known current-format damage:** consider [exact-target repair](#current-format-repair).
  A recognizable unsupported card artifact is not a restoration or discard case.
- **Unknown or incompatible state:** stay stopped. Compare the
  [source baseline](../architecture/durable-format-changes.md#current-source-baseline),
  [participating identities](#participating-identity-changes), [storage rules](#storage-and-interruption)
  and applicable cutovers: [conversation](#current-conversation-cutover),
  [card history](#current-card-history-cutover), [capabilities](#current-agent-capability-input-cutover)
  and [earlier changes](#historical-adoption-notes). Resolve unknowns first.
  For old `shell` paths check [workspace adoption](#card-workspace-pathname-adoption)
  before the first WORK-01 upgrade or any later upgrade without conversion.
- **Incompatible retained history or identities:** choose a separately consented
  [destructive reset](#destructive-reset) or an explicitly owner-requested
  [external offline migration](#explicit-external-offline-migration), if feasible.
  Startup is not a probe. There is no packaged conversion, old reader,
  normalization, generated compatibility alias, dual path, automatic reset or
  selective restore. Rollback needs separately authorized matching state and
  release, not just an older binary.

[Work GC](./work-gc.md#preview-first-delete-separately) has its own exclusion
rules. It neither commissions source nor settles historical calls or running
cards. Its limited projections can be skipped when unnecessary; success proves
no compatibility. There is no elapsed deadline or replay on interruption.
See [Storage Policy](https://github.com/salva/saivage-v3/blob/HEAD/AGENTS.md#storage-policy)
or [choose another task](./index.md#choose-the-safe-next-task).

## Stop on uncertainty

`PublicationOutcomeUnknownError` means the primitive may have committed. Fatal
delivery writes a fixed stderr diagnostic and exits without application cleanup.
An uncertain Saivage publication, move or truncation overrides every procedure:
**no follow-up read, write, logging, response, effect, inspection, retry, rollback,
replay, reconciliation, cleanup or release**, including report updates, temporary
file inspection, descriptor cleanup and lock or prompt release.

A separately authorized new lifecycle cannot settle that outcome. For that new
operation, positively establish no owner, handle only the exact abandoned lock
under its separate procedure and start a genuinely new matching process only
when authorized. A malformed lock after an interrupted first write fails closed.
New startup freshly consumes canonical state and may settle a valid running
prefix. Never automatically repeat failed startup. Only an explicit Run launches work.

## Selected configuration and prompts

1. Identify the exact target, service, source and intended release, selected YAML,
   compiled workflow identities and selected prompt closure. Use the
   [configuration guide](../guides/configuration.md) and actual release contracts.
2. With reconciliation authorized, stop the exact service and establish
   [offline exclusion](./deployment.md#offline-exclusion-and-complete-backups).
   Preserve customization, credentials, identity, operator objectives, source and docs.
3. Author one complete current configuration. `agents`, `analyst_agent` and
   `models.routes` are named catalogs, not old role-key overlays. Supply the complete
   closed `card_types` map including `project`, or omit the whole map for the
   registry's current `classic-typed` default. There is no deep merge or invalid-map
   fallback. Each child type, scoped agent, route, operation, record and prompt must
   resolve. Omission or bundled fallback can resolve differently or fail after upgrade.
4. Reconcile selected role, node, edge and fragment hosts, preserving instance
   guidance. Source updates do not replace materialized prompts. The non-native
   bundled fallback uses the current `classic-typed` closure, not a cross-profile
   union. Resolve references through the actual instance and bundled roots.
   See [prompt architecture](../architecture/prompts.md).
5. Check [participating identities](#participating-identity-changes) and all
   cumulative durable differences before using retained state. Compilation
   and startup alone cannot establish compatibility.
6. Only when authorized, start a new process. Compare **System → Installed workflows**
   (compiled graph) with the intended graph and **System → Configuration**
   (saved inputs) with the intended inputs. Stop on mismatch. Neither a marker
   nor saving, browser reload, Project Stop/Run, Pause/Resume or MCP refresh
   establishes adoption.

`reconfigure` validates and publishes selected next-start YAML and reports
`requires_restart`; it does not install a new live workflow/prompt binding.
Configuration warnings for missing interpolation variables do not probe credentials
or authorize repair. Correct variables in the actual service environment.

### Check selected prompt changes

**Record selection text.** Check the selected record hosts and fragments
offline, including unchanged materialized overrides. Future `recordSelection`
substitutions are plain text. Check for surrounding JSON or references to
fields of the former observation objects. Existing-config `init` does not
reconcile these files. Source changes neither establish what is installed
nor authorize changing it.

Check request capacity with retained conversations as well as fresh ones.
Wording alone does not fire another prompt. An older acceptance that no
longer renders exactly stays in history but cannot serve as a write reference
or prove visible data. Without another match, a still-required current
acceptance adds its full value or preview alongside the old occurrence while
both are in context. A request that previously fit can fail admission.

This rendering change alone needs no format bump, migration or history rewrite.
For source rollback, revert the matching code, tests and docs together and
rebuild. The same mismatch can occur in reverse. This does not roll back
installed inputs or retained history.

**Retiring temporary Planner or interruption workarounds.** A release changes
the bundled guidance and the way the runtime presents historical interruptions.
It does not replace installed prompt overrides or a separately provisioned
skill. Neither existing-config `init` nor Run performs that upgrade.

1. Under stopped exclusion compare materialized and custom Planner, Executor
   and Analyst roles, process hosts and included fragments with the matching
   release and profile. Compare any separately provisioned
   [Analyst recovery skill](../guides/configuration.md#optional-analyst-recovery-skill).
2. Check what each workaround protects. A temporary ban on reading an interrupted
   checkout may be redundant where authorized verification is available and
   unsafe writes still wait for settlement. A specific access restriction or
   unresolved writer is different. Retire only clauses whose purpose the
   replacement covers. Preserve unrelated customization, binding decisions and
   safeguards. Check task directions with their owners; accepted briefs do not change.
3. Verify composition offline, including role, task, handoff, tool grants and
   recovery guidance, before authorized adoption in a fresh process. Do not
   rewrite retained conversations or summaries.

This wording change alone needs no durable conversion. For source rollback,
revert coordinated prompt and presentation changes, fixtures and docs together
and rebuild. This cannot restore installed inputs, change summaries or undo effects.

The [show-once directive](../architecture/prompts.md#show-once-text) belongs to
selected prompt files, not YAML. No shipped prompt opts in. A changed template
affects fresh renders, not marks on recorded occurrences. Check both the selected
files and retained state before considering a revert: an older compiler can
reject the directive and older strict readers can reject `show_once` or
`guidance` even at format 15. Revert source, compiled server and web assets,
prompts and docs together only with matching inputs and acceptable retained
state. Otherwise keep the project stopped. Never strip marks, rewrite selections
or roll back the binary alone across such writes.

### Check profile and delivery choices

Fresh default `classic-typed` initialization selects
`agents.reviewer.project_descendant_delivery: on_demand`. With existing
configuration, `init` preserves YAML, prompt hosts and the template marker.
Omission keeps the detailed inventory even with the default type map.

Adopting [on-demand delivery](../reference/configuration.md#agents) requires
authorized stopped reconciliation of selected agent input and prompt overrides.
Use a fresh server process and matching web assets. Check `project.review` for
`descendant_context.delivery: on_demand` in **System → Installed workflows**.
Older strict readers reject the agent key: a separately authorized rollback
needs matching inputs without it and matching server and web assets. This choice
alone needs no migration and authorizes no deployment. It affects future messages
only; do not rewrite history. Old inventories can still occupy context.

## Current conversation cutover

The current source requires conversation format **15** for current and previous
indexes, ordinary and compacted genesis, and segment envelopes, with nested
refusal marker version **3**. Keep earlier or mixed state stopped. Startup does
not convert it; neither repair nor work GC is a converter or fallback. Installed
applicability is unknown. See the [format reference](../architecture/durable-format-changes.md#private-refusal-evidence-cutover).

The [optional conversation extension](../architecture/durable-format-changes.md#conversation-15-retained-optional-extension)
needs no conversion of valid format-15 state from the preceding source.
Absent `show_once` means unmarked; absent tool `guidance` adds no text.
New occurrences can coexist with those rows. This does not relax the 14→15
cutover or establish that a previous format-15 build can read new writes.

Format 13 with marker version 1 already retained the private response. Format 14
with marker version 2 added an attempt-computed public override and independently
changed retained process-result interpretation at primary composition. Format 15
keeps the format-14 process-result interpretation and drops the public response
copy. It does not require reconstructing missing display text or declaring that
historical private and public views matched. See the
[13→14 change record](../architecture/durable-format-changes.md#source-owned-projection-and-retained-conversation-cutover).

In a separately authorized [external offline migration](#explicit-external-offline-migration),
the exact selected private response and actual identities could in principle be
carried forward from either marker format. That is not byte equivalence or
release-wide validation: assess the complete source and target contracts,
including retained process results and independent historical exchange evidence.
The version-2 display copy was not original provider evidence; removing it can
still lose historical display content. Assess concrete loss and obtain explicit
consent before effecting it.

Source completion authorizes no migration, deployment or [destructive reset](#destructive-reset).
There is no binary-only upgrade over incompatible state; once format 15 has
been written, reverting only to a binary that requires format 14 or 13 is unsupported.

## Current card history cutover

The current source requires immutable card history **format 8** for ordinary
`card-version` and `card-tombstone` artifacts. Format-7 artifacts are incompatible
even if they declared no prerequisites. Keep earlier or mixed retained card
history stopped: consumed incompatible selections fail, and startup does not
inspect every predecessor or convert any of them. Repair is not an adoption path.
Installed applicability is unknown. See the
[7→8 source record](../architecture/durable-format-changes.md#declared-card-prerequisite-removal-2026-12-02).

For incompatible state, compare the pinned source and target releases before
choosing a separately consented [destructive reset](#destructive-reset), which
loses generated history, or an explicitly owner-requested
[external offline migration](#explicit-external-offline-migration), if feasible.
Migration requires all offline gates, including a complete preserved backup and
strict complete candidate validation. It also requires an explicit fidelity
decision for historical declarations and the enforcement they represented.
Do not silently remove or reinterpret those facts, or fabricate acceptance.
Disclose unavoidable concrete loss and obtain explicit consent before effecting
it. Retained conversation format 15 still records past tool calls and results as
evidence; this card change alone does not require rewriting that evidence.

Deliberately reconcile selected materialized or custom Planner prompts with
explicit activation on usable inputs, and update external clients to the current
create and inspection schemas. Source completion does not update installations,
supply a converter or authorize migration, reset, deployment, start or Run.
Binary-only rollback after format-8 writes is unsupported.

## Current agent capability input cutover

Before starting the matching release on an existing target, reconcile the
selected capability YAML and, independently, any external Analyst launch list.
Installed applicability is unknown.

1. In the selected YAML, including any selected override, update every
   `agents.<name>.capabilities.format_version` from **2** to **3**. Remove
   `reorder_child` wherever it was granted and remove any grant that would
   have no tools left. Preserve the order, resource clauses and scope of surviving
   authorized tools. Format 2 is rejected even with empty grants; a format 3 grant
   still cannot name the retired binding. Fresh config-absent init provisions the
   current input; init on existing YAML does not upgrade it, and generated-state
   reset does not fix a stale operator input.
2. For `external` and `both`, review `--analyst-mcp-tools` in the selected command
   or service unit. This list is unversioned and independent of YAML adoption.
   One stale `reorder_child` rejects the whole list. Removing it from a singleton
   leaves no valid list; omission is not a fallback. The operator must explicitly
   select an authorized, supported nonempty subset of the corrected Analyst
   grants, with unique exact names. Startup does not silently drop names,
   substitute a binding, widen authority or change mode.

This input change alone needs no retained-state migration. Card history remains
format 8, card heads format 1, conversations format 15 and the shared app log
envelope version 2. Existing sibling sequences, historical reorder transitions,
calls, results and audit rows remain intact. The live tree filters tombstones and
new links append to the existing sequence. Dynamic MCP definitions remain
format 2. See the [source record](../architecture/durable-format-changes.md#sibling-reorder-retirement).

Pair the intended release with matching inputs. A rollback to the preceding
release is a separate authorized operation requiring matching format 2 YAML
and matching launch inputs; reverting only the binary over format 3 YAML is
unsupported. That rollback restores the reorder capability. Source completion
does not update installed inputs, supply a converter, or authorize deployment,
migration, reset, start, restart or Run.

## Native Git initialization boundaries

The opt-in classic-git profile requires all four explicit init provisioning values
or a complete preauthored ON configuration. Init leaves delivery selected without
starting Run. Its source/compiler availability is not deployment authorization.
Its initializer never adopts a partial root or existing private ref. A failed
rootless initialization may retain generated directories, execution evidence and
an allocated private ref; later init/start refuses it without discovery or replay.
Reset remains a separate destructive choice, not a ref cleanup or retry protocol.
Before deleting any generated root, native reset requires clean explicit delivery
and a separately configured unused private namespace. Equal ref tips do not make
an existing ref reusable. Preserve failure evidence and obtain the appropriate
reset/recovery authorization; do not infer that generic reset advice removes Git
refs or guarantees lossless recovery.

Compare [native Git cutovers](#historical-adoption-notes) even for OFF projects.
For fresh provisioning see [commission native Git](../guides/configuration.md#commission-native-git).

## Other selected inputs

Adopting optional `agents.<name>.quality_tools` requires a matching release supporting
its initial format1 input, paired tool grant and preprovisioned pinned dependencies.
Old binaries reject this section. Source completion is not installation adoption,
migration consent, reset consent or permission to start/Run. No runtime probing,
download or fallback converts an older configuration.

Optional observed source inputs use a distinct
[native prepare/adopt procedure](./observed-collections.md). Definitions, private
deployment descriptor and fixed key are operator inputs preserved by generated-state
reset. Native storage is external derived state, not a Saivage migration/reset root.

`init --profile classic|classic-typed|paad-typed|classic-git|newloop|newloop2|lean` selects a complete template only
when YAML is absent. It materializes missing prompt files, writes provenance, then
publishes YAML last. Existing YAML preserves the entire config/prompt/marker choice;
another profile is not an upgrade command.

`saivage init --profile lean` is a fresh native-Git OFF choice. Compare the
effective graph, grants, selected role, node, transition, record and initializer
text (including overrides), and session and record identities. Projects and
goals require `planner`, `design-reviewer`, `manager` and `reviewer` sessions;
leaves use `executor` only. Matching routes or a marker cannot establish this.
Before adoption the coherent source change can be reverted. Neither reverting
code nor editing YAML safely switches retained identities. Keep incompatible
state stopped; this choice authorizes no conversion, reset or deployment.

For `newloop2`, match both the selected graph and effective prompts before using
the incorporation return. The current source has `goal`'s
`debt-assessment / ready_to_incorporate → deliver`; `project` has no such edge.
The selected hosts must agree on the return, writer handoff and evidence for
final clearance. A matching marker, a package upgrade or revert, or a prompt-only
change does not establish that match. Upgrading or reverting the package does not
rewrite materialized workflow or prompts or reverse project effects. Reconcile
inputs under [stopped reconciliation](#selected-configuration-and-prompts); replacing retained YAML is not identity
adoption. See [fresh profile selection](../guides/configuration.md#choose-a-fresh-profile)
for new targets.

If ordinary init is otherwise admissible after a partial prompt-only
materialization with no generated work, a config-absent retry skips prompt
destinations that already exist. It does not refresh stale or customized files.
Establish the effective closure instead of assuming that retrying copied the
whole current bundle. Layout and configuration outcomes are reported independently,
only after strict admission succeeds. Existing generated work still requires
compatible selected identities.
Partial generated roots cannot be combined with first publication; remain stopped
and obtain the appropriate separately authorized procedure, not `init --force`.

### Offline command inputs

Before init on retained inputs, repair inspection or reset, resolve the exact
canonical cwd `.saivage/saivage.yaml`, its **interpolation environment and selected
prompt/workflow closure** against the intended matching service inputs. These
commands do not consume Start's `--config`, `--project-root`, `SAIVAGE_CONFIG` or
`SAIVAGE_PROJECT_ROOT` selection. Control commands have a different ancestor-root
rule; see the [command matrix](../reference/configuration.md#command-specific-input-selection).

A service-only alternate YAML does not carry across to offline commands. Neither
the same filename nor byte-identical YAML proves effective equivalence. Divergence
blocks the operation pending an explicitly scoped stopped-input reconciliation
decision, after exclusion and a successful complete preserved backup. Do not copy
or merge service YAML automatically, overwrite canonical inputs, or use init/reset
as a configuration probe. Repair uses these workflows for eligibility; reset uses
them to publish the fresh root and required participants.

### Participating identity changes

After generated work exists, including the initial root, renaming, removing,
replacing or changing scope of a participating card agent; changing selected
Analyst; rebinding a reached node to another agent; or changing existing workflow
node/state identities is incompatible adoption. This applies to reached active,
non-tombstoned cards including DONE/FAILED, not only running actors or all unused
catalog declarations. Tombstones terminate admission. Identity-retaining prompt,
route, tool, edge, outcome, unused-declaration or new-type edits do not unconditionally
require reset, but still need exact retained-contract comparison.

For example, adopting project `assess-completion` while removing reached project
`handle-notifications` is an identity change even if that old node never executed.
Historical names/results must not become fabricated executions of the new node.
Required configured session indexes are not a prior-graph detector: same-agent node
removal can pass startup. Never infer compatibility from readiness or enumerate old
session directories to manufacture an identity inventory.

Selected Oversight is lazy. Changing a never-used selection without established
history does not itself require reset; replacing known established identity is an
operator-assessed incompatible cutover. Absence of its exact index remains different
from missing referenced content. Required Analyst and reached card-agent indexes
must exist; a valid empty index is legitimate. Missing required indexes fail, never
create replacement history or grant permission for manual mkdir/publication.

### Outside-boundary inputs

Preserved inputs need deliberate current-release reconciliation under either
adoption path. This includes skill entries: exact `name`, normalized relative `file`
and duplicate-free `target_agents`, each naming a configured skill-enabled agent.
Do not remap targets from old fixed role labels; the default Planner lacks `skill`.
Absent and empty indexes need no invented entries. Reset does not parse or fix them.

The old config path `.saivage/saivage.json`, removed keys `streaming`,
`card_type_set` and `mcp_reconcile`, and old prompt layouts and result fields
are examples of obsolete forms, not supported alternatives or a conversion checklist.
Compare the owning schemas and semantic consumers in the pinned source and intended
target releases for the selected inputs, workflow and prompt closure, and results.
The [format reference](../architecture/durable-format-changes.md#purpose-and-evidence-limits)
provides only selected evidence. Neither a missing entry nor matching format numbers
establishes compatibility. If applicability is unclear, stop; do not start to test it.

**Old filename only, by separate authorization.** This is not a startup step
or a migration utility. Verify the exact target and selected inputs, exclude
writers while stopped and successfully complete and preserve a full backup first.

1. Establish that `.saivage/saivage.json` is the identified ordinary source file.
   Check for the **entry** `.saivage/saivage.yaml` without following links.
   Any entry, even a directory or dangling symlink, blocks. So does an ambiguous
   source, inspection error or uncertain absence.
2. Require a verified exact-path rename that fails on collision without replacement.
   An existence test can miss a dangling link; ordinary moves can replace an
   entry or move into a directory. A silent skip is not success. If the operation
   is unavailable or success unestablished, stop: no overwrite, merge, retry,
   fallback or startup. [Uncertainty](#stop-on-uncertainty) forbids follow-up.
3. After known success, reconcile the selected inputs privately. JSON syntax
   does not establish current schema validity. Runtime provides no rename or fallback.

Reconcile notification recipients/urgency/conditional edges and required disabled
Oversight policy as well as enabled behavior. Prompt filenames follow references,
not agent names; shared references share content. Direct one-level includes and
host-specific placeholders are strict. Exactly one generated contract placeholder
belongs in each workflow-agent host; structural compilation cannot certify natural
language consistency. Do not translate obsolete `status` results to `outcome` or
recover parent activation direction from transcript history. Initializers are
create-if-absent data, not permission to backfill old baselines or relabel authorship.

## Current-format repair

**Trigger:** strict consumption rejects a current selector, selected document,
required index or current segment. Supported repair uses only the exact previous
slot, immediate indexed conversation predecessor, reported current torn tail or
separately eligible synthetic card discard. It launches no work, appends no semantic
closing, scans no history and never regenerates a head.

1. Stop the exact service, prevent automatic restarts and positively verify no owner
   or project process. Every pre-existing lifecycle lock blocks, even positively
   dead. Resolve only the exact abandoned lock through the separately authorized
   [lock procedure](./runtime-control.md#abandoned-locks); malformed/indeterminate
   observation is not proof of absence.
2. Successfully complete and preserve a **fresh complete stopped-project backup**.
   Keep exclusion throughout. Existence alone proves neither completion nor a small
   loss bound. The CLI does not create or inspect the archive.
3. Resolve the [offline effective inputs](#offline-command-inputs) before inspection.
   From the exact root use the positively identified matching current build, choosing
   **one** target. [Review possible losses](#what-restoration-can-lose) first.
   Backup and report paths must be absolute and outside cards, agents, logs, work, repair-attic
   and locks, lexically and through resolved aliases. Report must be fresh, absent
   and outside the declared backup. Ordinary source-side project paths are allowed;
   prevent recursive self-inclusion in a full backup. Strict identity/config/workflow
   loading and exclusive bound lifecycle ownership with null control endpoint apply
   throughout. There is no unattended/`--yes`, all-target, arbitrary-file or resume mode.
   [Uncertainty](#stop-on-uncertainty) stops everything, including reporting.

For step 3, choose just one of these alternatives:

**Card:**

```bash
saivage repair --target card:card-a --backup /absolute/preserved-backup --report /absolute/fresh-report.md
```

**Or a record:**

```bash
saivage repair --target record:card-a/brief.md --backup /absolute/preserved-backup --report /absolute/fresh-report.md
```

**Or a conversation:**

```bash
saivage repair --target conversation:agent:executor:card-a --backup /absolute/preserved-backup --report /absolute/fresh-report.md
```

4. Type `BACKUP COMPLETE <target>` before inspection. If inspection succeeds,
   read the proposal and external provisional report, including exact moves,
   losses and tail effects. If the CLI proposes changes, type
   `REPAIR <target>` only to consent to those effects. The CLI then rechecks exact
   inspected bytes/absence; a change aborts. Refusal leaves candidate bytes untouched,
   including torn tails. Reports expose safe identities/paths/counts, not corrupt
   contents or credentials.
5. Read known completed steps and the final exact-owner validation. Another independent
   defect may still block startup. Restart is separate and only when authorized;
   repair or startup is not Run. Existing semantic owners may append their authorized
   uncertainty mates/recovery notices at restart/actual use, never replay old calls.

### What restoration can lose

For a card or record, even a usable previous head cannot tell you which file
is wrong if the current head and a readable document disagree. For example,
a head may name a valid acceptance belonging to another record. Moving it
could break that record. Ordinary repair stops at the disagreement **before
checking the previous slot**. It neither replaces the head nor moves the body.

When the previous selection passes inspection, check the proposed order:

- **Invalid head:** move that head to the attic before publishing the replacement.
- **Malformed selected body:** publish the replacement head first. Only after
  that succeeds, move the exact malformed card artifact, pending notification
  or accepted record to the attic.
- **Missing head or body:** publish the replacement head without a move.

| Target | Candidate and consequences |
|---|---|
| Card | Exact previous head plus selected documents. Fresh head UUID, never rename prev over current. May lose latest lifecycle, queue or membership and resurrect prior state/unlink descendants. Queue-only prev may select the same broken artifact. No older search. A recognizable unsupported card artifact in any inspected selection refuses before a proposal; repair does not try another slot after that refusal. |
| Record | Complete previous record head with a fresh head UUID, including baseline, draft and accepted selection where present. Newer changes to any of these can be lost. Healthy current is a no-op; an optional record absent from both slots stays absent. Record damage never permits healthy-card discard. |
| Conversation index | Exact valid previous index. Fresh-publish it before any reported now-current tail truncation. No replacement empty history or genesis discovery. |
| Newest conversation body | With a strict-valid index, roll back only to its immediate **wholly valid** indexed predecessor. No first-segment rollback, corrupt predecessor salvage or historical-tail truncation to qualify. |
| Current torn suffix | Only an identifiable unterminated suffix after complete retained-prefix validation. Tail-only proposal leaves selector unchanged. Complete malformed prefix fails unchanged, even if followed by a torn suffix. |

Conversation rollback can lose potentially days of interactions since compaction.
Known coverage/time is reported, unknown loss stays unknown; external effects are
not undone. Missing/unusable previous slots and unsupported global/record damage
are blockers, not permission for discovery, normalization or synthetic history.

### Separately confirmed card loss

Only independently unusable **current AND previous card selections** qualify.
Disagreement can make one card selection unusable, but a usable previous
selection blocks discard even if ordinary restoration refused.
A recognizable unsupported card artifact in either inspected selection refuses
before a proposal; it does not count toward discard eligibility. A healthy current
selection refuses discard without inspecting the previous slot.
Strict ancestor membership must prove reachability; repair a broken ancestor
separately. Apply **all** [repair gates](#current-format-repair), including
exclusion, fresh backup, effective inputs, report, consent and recheck.
Discard loses the card's own data and unlinks all its descendants permanently.
Choose only one target:

**Non-root:** type is explicit operational input, not recovered evidence.
It must be compiled and parent-permitted; depth twelve requires a leaf type.

```bash
saivage repair --target card:card-a --discard-card --card-type code --backup /absolute/preserved-backup --report /absolute/fresh-report.md
```

**Or project:** fixed type; every prior project descendant becomes unreachable.

```bash
saivage repair --target card:project --discard-card --backup /absolute/preserved-backup --report /absolute/fresh-report.md
```

After ordinary repair consent, separately type
`DISCARD CARD <target>` for catastrophic own-data and descendant-reachability loss.
The procedure moves only six exact own roots wholesale into a fresh attic UUID:
`card-head.json`, `card-head.prev.json`, `card-history`, `mailbox`, `records`,
`conversations`. Known absent roots are reported without inventory. Never move
`children` or the entire namespace. Parent link/siblings, child bytes, globals,
source/work, identity/configuration/credentials and logs are unchanged. Former
children stay unlinked and ignored forever, count/content unknown. **Project discard
unlinks every prior project descendant.**

Replacement is visibly synthetic `runtime:repair` FAILED v1, fresh artifact/head
identities, empty membership/order/pending, accepted loss status, honest
placeholders for all required bootstrap records and empty conversation indexes for
the card's configured agent sessions.
No metadata, old approval or requirements are recovered. FAILED prevents direct
activation only while FAILED: a later explicit healthy-ancestor Run may let its
parent agent (Manager in Lean) reopen it to CHANGED and execute placeholder requirements. Replace lost
requirements first; this is recommended, not an operator-only enforced hold.

### Repair failure and retained attic

**Stay stopped and keep automatic restarts disabled.** Preserve the backup.
If inspection refuses before a proposal, there is no provisional report or
action consent prompt. Repair leaves both slots and selected bodies untouched.
That refusal is not permission to discard a card or edit files by hand.

Repair is nontransactional. Known completed steps are reported only after success;
the first known failure, including report failure, ends the attempt without retry
or compensation. Partial moves/bootstrap may require a new backup and separately
consented attempt. [Uncertainty](#stop-on-uncertainty) forbids report updates,
descriptor cleanup and lock/prompt release as well as reads/writes/logging.

Attic retains only the procedure's exact corrupt-path/eligible six-root moves.
Never inspect, restore or adopt old attic contents. Files refuses attic and resolved
aliases before listing/content/preview; there is no attic restore/browser endpoint.
Reset preserves it. Unsupported damage is not implicit discard or migration consent.

## Destructive reset

**Consequence:** loss of generated cards, authored records/drafts, conversations and
selected images, logs, captures and work beneath exactly `.saivage/cards`,
`.saivage/agents`, `.saivage/logs`, `.saivage/work`. A preserved backup does not retain
continuity in the reset installation. Reset is not target-project cleanup.

1. Identify exact project, inactive service and matching built artifact. Establish
   [offline exclusion and a successful full stopped backup](./deployment.md#offline-exclusion-and-complete-backups)
   under workspace `tmp/` **before input corrections, pruning, reset or restart**.
   Backup failure blocks. An additional opaque generated-state archive is optional
   only when separately requested; never inspect descendants to choose contents.
2. Obtain explicit concrete irreversible-loss consent for all four roots. Source,
   deployment approval, startup rejection and backup existence are not that consent.
3. Preserve and deliberately reconcile outside inputs: configuration, credentials,
   project identity, operator inputs, prompts, skills, instructions, source and
   canonical docs. Do not change objectives or use backup/generated descendants as a
   reconstruction/merge workspace. Every existing lock blocks reset; exact abandoned
   lock handling needs separate positive absence proof and authorization.
4. Check [native Git reset prerequisites](#native-git-initialization-boundaries)
   before deletion. [Uncertainty](#stop-on-uncertainty) precludes even verification.
   Resolve the [offline effective inputs](#offline-command-inputs). From the
   exact project root invoke only the positively identified matching release,
   never an old or global binary:

```bash
node /absolute/matching-release/bin/saivage.js reset
```

Reset acquires the lifecycle lock, removes the four trees wholesale and publishes
fresh project/root-participant/selected-Analyst state under the lock. It does not
selectively inspect, rename, restore or normalize histories.

5. Verify preserved outside inputs, canonical new root, required bootstrap selections
   and released exact lock. Other roots remain absent until their owners establish
   them. Keep target outputs, `.saivage-search-ignore`, dynamic MCP definitions,
   diagnostics, repair-attic and lock siblings unchanged. Never copy old logs/history
   back or use `git clean` to make a semantic target blank slate. Target cleanup needs
   a separate source/fixture/output/backup decision under that project's rules.
6. Only if authorized, start the same build and verify artifact/configured Analyst,
   health/readiness and benign authorized fresh behavior without disclosing secrets
   or transcript content. A provider test spends and needs permission. Run/resume
   remains separate. Reset cannot establish why state was missing or prove no old effects.

## Explicit external offline migration

Only an explicit project-owner request for the identified project and matching
release authorizes this external workflow. Deployment/update/repair/reset permission
is not migration consent; migration permission is not blanket loss consent. Choose
manual transformation or narrow task-specific scripting under `/home/salva/g/ml/tmp/`.
No shipped/tracked reusable migration utility or core compatibility path.

1. **Resolve scope:** exact project/service/container/workspace, known source release
   and contracts, pinned intended release, complete boundary and intended input,
   release and service actions. Compare actual release schemas/semantic consumers
   alongside the [format reference](../architecture/durable-format-changes.md),
   including equal-number incompatibilities/unknown applicability. Do not probe by
   starting incompatible binaries. Explicit in-scope start/deployment needs no
   ceremonial reconfirmation; Run/resume and unrelated actions need authorization.
2. **Stop and exclude:** stop the exact service, prevent automatic restart and
   positively establish no owner/process. Maintain exclusion through cutover, or
   positively reconfirm before source inspection, candidate mutation and cutover.
   Live/malformed/indeterminate/ambiguous ownership blocks. Abandoned-lock handling
   remains a separate verified/authorized exact operation, never takeover.
3. **Back up before generated inspection/transformation:** successfully finish a
   complete stopped target-project backup under workspace `tmp/`, preserve unchanged.
   Existence is insufficient. No descendant inspection to select a partial backup;
   backup is evidence, not candidate or operational authority.
4. **Build an independent complete candidate:** outside installation and backup,
   without writable aliases/hardlinks back. Copy canonical source state and transform
   that copy, including historical rows/documents, or rebuild current-format state.
   No in-place edits or selective merges into retained roots. Cover cards/agents/logs/work
   together or the explicitly selected whole workspace, preserving outside inputs
   unless an actual required change is in scope. Follow known canonical identities,
   committed references and indexed history. Missing facts/corrupt links block or
   limit fidelity; never fabricate or adopt orphans. Opaque copies grant no discovery,
   interpretation or promotion of temporary, unlinked, attic or uncertain artifacts.
   Preserve established empty directories or derive them from target bootstrap
   owners; genuinely lazy roots stay lazy. Regular files alone are insufficient.
5. **Evidence fidelity:** preserve representable identity/order/attribution/content/
   references. New selectors/IDs, renamed paths, re-encoded rows and derived
   commitments are structural transformations, not automatically historical loss,
   but cannot masquerade as observed tool effects, acceptance, producer provenance
   or old events. Report byte-identical, semantically/history-faithful, structurally
   transformed, omitted and uncertain parts with evidence/limits. Neither promise
   losslessness beforehand nor categorically deny equivalence. Disclose concrete
   unavoidable loss and obtain explicit owner confirmation before loss/cutover.
   Unresolved required provenance or representability blocks, never weaken validation.
6. **Strictly validate all canonical candidate history:** use actual pinned release
   schemas and semantic consumers, not mirrored/weakened validators. Include card/
   record relationships, lifecycle/provenance, configured card/global sessions,
   all indexed segments/context/tool results, provider/app-log evidence, exact
   referenced work, config/workflow/prompt closure and established directories.
   No orphan scans/certification. Startup/readiness is insufficient; init/startup
   is not assumed pure validation. Offline validation calls no providers/tools and
   mutates neither original nor backup. Failure blocks cutover. Correct known
   candidate-construction mistakes externally, then revalidate the complete candidate.
7. **Cut over only the authorized complete boundary to the matching pin:** exclusion,
   successful preserved backup, fidelity/loss confirmation and strict validation
   must hold. No mixed roots, binary-only downgrade, selective backup restore or
   multi-root atomicity/recovery promise. First failure stops; uncertainty permits
   no artifact inspection, retry, rollback, reconciliation or automatic continuation.
   Report known successes separately from uncertainty and seek a separately scoped
   next operation.
8. **Authorized start and report:** start only if actually authorized, only the
   matching tested release, then verify separately. Health proves neither history
   fidelity nor continuation/unchanged chain. Never automatically Run/resume. Keep
   authentication and outbound confidentiality. Preserve an external task-local
   report under workspace `tmp/`, outside backup/generated state, recording request,
   scope, releases, evidence, method, fidelity/structural provenance, omissions/loss
   consent, uncertainties, validation coverage/results and known actions. No generic
   ledger/schema or synthetic canonical migration event.

The [external-migration skill](https://github.com/salva/saivage-v3/blob/HEAD/.opencode/skills/saivage-format-migration/SKILL.md)
supports execution under policy; reading it grants no consent.

### Card workspace pathname adoption

Before upgrading an existing installation to the first release containing
WORK-01, or any later release if not yet converted, establish which old
`shell` paths need continuity. Fresh installations use `public` and `repos`;
neither runtime, `init`, deployment hooks nor packaged utilities create or
check an old-path link. The `SAIVAGE_CARD_SHELL_ROOT` variable in the new
release names `public` directly, regardless of whether the old pathname exists.

1. **Resolve scope and authority first.** This is an external operation under
   the [offline migration gates](#explicit-external-offline-migration), not a
   live rename or a consequence of deployment consent. It requires an explicit
   project-owner migration request for the identified project and release. Identify the exact
   managed project, service and deployment, source and pinned matching target
   releases (including intervening contracts), complete state boundary and
   owner-identified affected card roots. Derive exact paths from established
   identities and authorized source references. If coverage of required old
   paths or intended actions is unclear, stop for owner evidence. Do not
   enumerate opaque work or history to discover old projects, inspect
   noncanonical siblings or adopt unlinked cards.
2. **Exclude writers and preserve evidence.** Stop the exact service, exclude
   restarts and positively establish no owner or surviving writer. Unresolved
   locks block. Complete a fresh stopped target-project backup in workspace
   `tmp/` before inspecting or transforming generated contents, and preserve
   it unchanged. Work only on a complete independent candidate outside the
   installation and backup, with no writable aliases or hardlinks back.
3. **Transform only established exact paths on the candidate.** For an
   ordinary `.saivage/work/cards/<card-id>/shell` directory with an absent
   sibling `public`, rename the
   whole directory intact to `public`, then create a relative symlink at
   `shell` with link text exactly `public`. Existing checkouts stay inside
   `public`; do not re-clone them or redistribute them into `repos`.
   An already converted layout needs no repeat effects only when provenance,
   exact relative link and ordinary sibling target are established. For
   established lazy absence with no old path to preserve, create no link.
   Neither a missing `shell` entry nor an equal discriminator establishes
   whether conversion occurred. If the available evidence does not establish
   the state, stop and report what is missing. An ambiguous public-only state,
   a `public` collision (even empty), wrong or dangling link, unexpected type
   or unclear prior partial effects blocks: do not merge, replace, discard or
   guess.
4. **Validate both compatibility and known retention dependencies.** Use the
   pinned release's actual strict consumers on the complete candidate,
   including linked card and indexed conversation history, records, exact work
   paths, evidence, configuration, selected scripts and prompt closure. Verify
   legacy native and supported `work:///` lookups on the candidate without
   launching commands there. Only ordinary pathname continuity is intended;
   neither process survival nor acceptance by strict consumers follows from
   a symlink. New command bindings have separate source fixtures. Assess
   retention from bounded, already-evidenced inputs only. A recognized exact
   legacy path or exact legacy directory paired with a relative pattern can
   resolve through the link. But a parent-scoped pattern such as
   `shell*/install-check/result.ts` under `work:///cards/project` matches the
   physical inventory and can lose protection after the rename. Block cutover
   for known required old-name glob-only reliance unless a separately
   authorized normal current reference protecting the needed target is
   established. A successful lookup or a backup does not supply that reference.
   If a required dependency cannot be preserved or evidence is insufficient,
   report the blocker. Do not scan for unseen reliance, edit historical rows,
   extend GC, or infer consent to edit custom scripts or overrides.
5. **Cut over only after strict validation succeeds.** Use the authorized
   complete boundary (`cards`, `agents`, `logs`, `work` together or the whole
   selected workspace) and matching pinned release. Restart and Run are
   separate actions; verify any authorized start separately. At the first
   failure, stop and report known effects separately from uncompleted or
   unknown ones. For example, a confirmed rename followed by a known link
   failure leaves a renamed directory without the alias. On
   [outcome uncertainty](#stop-on-uncertainty), stop immediately without
   inspection, retry, cleanup, rollback, further effect or reconciliation.
   A binary downgrade cannot undo the rename, restore old paths or recover
   deleted files. This procedure authorizes no installation, migration, loss
   or service action by itself.

## Storage and interruption

Saivage promises no persistence-loss bound, including authoritative/non-reconstructible
state. Current card/record reads validate exact heads and selected documents, not
every unconsumed predecessor. Historical traversal validates each reached link;
missing referenced history fails without fallback. Startup follows current committed
linked membership, terminates at tombstones and retains required indexes/current
sessions/evidence/records/app-log admission, including stopped-card streams. It is
not all-history or future-publication-layout certification.

Growing canonical JSONL owners validate the complete retained prefix before
truncating only an identifiable unterminated final physical suffix. Parseable JSON
without LF is still torn; interrupted UTF-8 in that suffix is permissible. Complete
malformed envelopes, unsupported versions/types, invalid rows/identity/policy/pairing
and empty/no-valid-prefix damage fail without salvage. Card/record JSON gains no
truncation. The selected current conversation file retains this rule even when
requested through a history route; older indexed segments are immutable and never
truncated. Process text, config/identity/indexes, temporaries and unlinked namespaces
gain no permission. Tail truncation is not semantic settlement or recovery.

Required established empty session roots/`versions/` and initial card `mailbox/`
must survive. Missing publication parents fail at actual use; no startup sweep or
manual mkdir remedy. See [established directories](../spec/system-specification.md#established-conversation-and-card-owner-directories).

The [current source baseline](../architecture/durable-format-changes.md#current-source-baseline) owns applicability
and historical changes, not a supported-version matrix or installation inventory.
Equal versions do not certify nested payloads, layouts, identities or provenance.
Examples include process inline heads/completeness/URLs, five-field reported usage,
per-session evidence, Responses `producer_account_id`, protected instructions and
record observations. Never invent missing usage, pixels, stream facts or producer
identity during adoption; unresolved required facts block. Historical summaries stay
genuine summaries, not fabricated local omissions. Documentation alone authorizes
no adoption; assess [historical literal keys](#workflow3-literal-protection-keys) separately.

When assessing the historical per-session-evidence change, present its measured
benefit and limits before an adoption decision: selected-session consumption can
remain linear; startup admits current configured sessions/established Oversight,
not every historical writer; duplicate validation is per stream, not global.
Old provider rows in the shared app log are not split by runtime. One complete
authorized adoption may cover multiple source changes in its pinned release, but
that does not make their distinct deployed discriminators interchangeable.

### Current selections, previous slots and orphans

Heads select immutable predecessor documents and current-only pending/draft data.
Ordinary card history can be sparse; accepted record documents are consecutive and
independent of mutable revision. Every card/record head publication gets a fresh
UUID: freshness is UUID **and** revision, not an old number or old review verdict.
Mailbox delivery appends conversation context before exact pending removal; duplicate
delivery after interruption is tolerated. Cleared/delivered/unselected bytes remain
ignored and unaddressable, not a queue-history API or cleanup opportunity.

Normal publication clears the exact previous slot, hardlinks current to it, fsyncs
the parent and performs fresh-temp replacement; initial known absence skips link.
No copies/retries/fallback. Interruption may leave no prev or prev equal to current;
inode damage can affect both. Normal startup/runtime never reads prev. Only the
consented repair procedure fresh-publishes a candidate; never rename prev over
current, regenerate a head from history or treat immutable predecessors as rollback.

Replacement uses one fresh exclusive same-directory UUID temporary, fsync, rename,
parent fsync. Harmless noncanonical temporaries, unindexed segments, incomplete or
unlinked card namespaces stay ignored forever: no scans, classification, warnings,
cleanup, reuse, repair or adoption. Reset's four whole-root deletion is not selective
orphan handling. Ordinary Node defaults filtered by umask apply, with no permission
repair. No database, generic recovery protocol or persistence coordination is implied.

## Historical adoption notes

These are source boundaries, not installed facts or a list of supported releases.
Compare the [current source baseline](../architecture/durable-format-changes.md#current-source-baseline)
and [choose the operation](#choose-the-operation). Keep incompatible or mixed
state stopped. None of these changes supplies a converter, authorizes deployment,
service actions, Run, migration or reset, or permits binary-only rollback across
incompatible writes. Match release, configuration and prompts. Retained-state
conversion requires the complete [external migration gates](#explicit-external-offline-migration);
[reset](#destructive-reset) requires separate loss consent.

**Own-assignment review, workflow 6→7.** From parent
`678c0536487d65a9adda1a4e78a335cbbbb9a995`, an accepted freshness review
includes the reviewed card's own configured accepted-bootstrap UUID/version.
Terminal promotion must still match it and cannot simultaneously accept a new
bootstrap draft. Custom self grants and ordinary nonterminal acceptance/direct
outcomes remain supported. No new graph edge is required. Workflow 6 is rejected,
not relabeled. Historical results cannot certify current assignment acceptance.
Unchanged then: card 7/head 1, accepted record 6/head 3, conversation 13,
execution 3, shared evidence 2, capabilities, mailbox, initializer and native policy 1.

**Card history 6→7.** From parent `887ecd07a69e5f5fc84d9bb86296e8c6aac9a813`,
ordinary and tombstone history lost `priority`, `urgency` and their update
grammar, including initial project/child and synthetic repair shapes. Unchanged
then: card head/mailbox 1, record head 3/accepted 6, conversation 13, execution 3,
shared provider/app envelope 2, workflow 6, capabilities and initializer 1.
Priority-only edits need a fidelity decision, not silent deletion or relabeling.
Opaque historical tool arguments/results need no rewrite for this change.
Reconcile materialized Planner hosts with title-only edits. Provider priority,
notification urgency, sibling order and activation did not change.

**Workspace paths.** Introducing `shell` as ordinary card work required no
conversion then. WORK-01 separately requires [pathname assessment](#card-workspace-pathname-adoption)
despite no discriminator change.

**Direct-object authority.** From `e1307b9b`, capabilities 1, workflow 6,
accepted record 6 and conversation 13 were required together; record head 3
did not change. New card-agent origins identify the actual author card, not the
target. Do not relabel historical authors. Strict nonself mutation results use
`card_acceptance`.

**Native Git.** Card history 5→6 required nullable Git facts even on OFF,
bootstrap and repair cards. No implicit nulls. Head 1, accepted record 5 and
conversation 12 were unchanged then. Execution 2→3 kept action meanings and
added distinct native evidence. Workflow 4→5 introduced compiler-owned correction
interpretation. Even OFF projects cannot use execution 2 or obsolete workflows.
See [initialization boundaries](#native-git-initialization-boundaries).

### Workflow3 literal protection keys

At the [workflow 2→3 boundary](../architecture/durable-format-changes.md#literal-authored-protection-keys-workflow-2-to-3-2026-10-21),
authored durable `compaction_key` values became literal parsed YAML strings
in **card workflows**, including record prompts and conditional/pending routes.
This exception does not cover the interpolated Git correction input. Explicit
workflow 2 fails even without substitutions. Omitted `card_types` selects the
complete current bundled map, not a historical reader. Compare the
[current baseline](../architecture/durable-format-changes.md#current-source-baseline)
and [participating identities](#participating-identity-changes).

Establish source-era effective keys and retained protection relationships.
Stored `expanded-name` differs from literal `${POLICY_KEY}` even if the variable
resolved to `expanded-name`. Both occurrences can stay protected; a later literal
occurrence supersedes only that key. Do not relabel or assume continuity, release,
supersession or losslessness. Conversation 12 and exact stored-key comparison
were unchanged then. Bundled templates declare no environment-generated protection
keys; installed customizations may differ. Use [stopped reconciliation](#selected-configuration-and-prompts),
not a version edit alone. Transformation needs [external migration](#explicit-external-offline-migration);
reset is not automatic.

## Generalized action output

The [2026-10-24 source cutover](../architecture/durable-format-changes.md#generalized-action-output-—-2026-10-24)
changed workflow 3→4, accepted record 4→5, ordinary/tombstone card 4→5 and
execution envelope 1→2 together, not unrelated families. These are not
[current versions](../architecture/durable-format-changes.md#current-source-baseline).
Materialized inputs must select `output_record`, not the removed shell-only
spelling. Authors carry actual operation/provider, source and body-bound size/hash;
never relabel returned text as stdout. Nested retained action IDs use qualified
grammar. Keep old or mixed state stopped and [choose authorized adoption](#choose-the-operation),
not generated-file edits or binary-only rollback.

## Scoped MCP input adoption

Before credentials, installation or another start, check [compilation and
startup reconciliation](./mcp.md#saivage-tools-to-configured-mcp-servers).
Native Git ON rejects enabled YAML peers even without autostart. Separately
retained dynamic peers never autostart but are enabled and can block later
reconciliation after earlier startup effects. Check both sources privately;
disabling one entry neither clears conflicts nor changes grants.

The earlier scoped MCP cutover introduced dynamic definitions format 2 records
`{connection,policy}` and capability input format 2 for scoped-card versus global
operation interpretation. Dynamic definitions remain at format 2; current agent
capabilities follow the [format 3 cutover](#current-agent-capability-input-cutover).
Operator `mcpServers` entries use initial per-entry format 1 and required
`policy:{controllerCardId,exposure:'card'|'subtree'}`. Installed applicability of the
source contracts is unknown; no deployment is certified by this source change.
Old/mixed inputs fail strict admission, without policy inference or autostart.
Reset preserves MCP configuration and cannot solve old definitions. Deliberate
matching release/input selection is required; retained-state transformation requires
the separately requested external offline migration gates, not startup conversion.
After adoption, binary-only rollback is unsupported; matched release/input restoration
is a separate authorized operation. No deployment/migration/reset is authorized here.
