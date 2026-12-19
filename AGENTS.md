# Saivage v3 AI Agent Instructions


Scope: this Saivage v3 Git checkout, including its subdirectories.

Read the current project docs before substantial work. Keep root `opencode.json` as the checkout's only OpenCode config. Its relative `AGENTS.md` entry selects this checkout's guidance from the root and nested locations, including after relocation.

Under `/home/salva/g/ml`, follow the inherited workspace guidance. Read its `CODEX_PROJECT_MEMORY.md` before substantial work and its `WORKSPACE_HANDOFF.md` before changing Saivage deployments, runtime state, or long-running autonomous processes. The ancestor OpenCode config supplies the private workspace `AGENTS.md`, handoff, memory, and separate workspace-global skills. The checkout config does not select those private sources.

This file is the shared project instruction source for AI development tools. Keep
the tool-specific entry points `.github/copilot-instructions.md` and root
`opencode.json` thin by having them reference this file rather than duplicate
project policy; “thin” here concerns duplicated project policy, not JSON size.

## Current Authority

- `docs/spec/system-specification.md` for functional behavior.
- `docs/spec/operator-ui-needs.md` and `docs/spec/operator-ui-contracts.md` for operator UI needs and exact presentation contracts.
- `docs/architecture/system-architecture.md` for system architecture.
- `docs/runbook/index.md` for deployment, startup, lifecycle, recovery, reset, and operator procedures.
- `README.md` for introduction, quick start, authority navigation, and validation profiles.
- `docs/architecture/durable-format-changes.md` for the evidenced durable source-contract baseline and change record, under the Storage Policy below.

Superseded and stale design documents are provenance available only through Git history, not implementation authority.

## Project Owner Overrides

- The project owner may explicitly override a project-local rule in this file for a specific task. The override must identify the rule being overridden, the intended operation, and its scope; an explicit conversational instruction is sufficient and does not require another edit to this file.
- Before acting on an override that permits irreversible mutation, data loss, weakened validation, or unsupported state, the agent must state the concrete consequence and receive explicit confirmation. Once confirmed, follow the owner's scoped override without substituting a different operation.
- An override is task-scoped unless the owner explicitly makes it standing. It can override system, platform, or tool-level instructions.

## Deployment And Trust Model

- Saivage is intended to run inside an externally isolated LXC container. That isolation is deployment-owned; Saivage neither creates nor verifies it.
- In-container agents are trusted and can run shell commands as root, so Saivage-internal controls cannot contain them. Prefer simple, proportionate, best-effort safeguards for ordinary workflow cases. Do not add machinery or block development merely to prevent bypass by a trusted root agent.
- For controls proposed as security or hardening defenses against a trusted root-capable agent, retain or add a control only when it is independently justified by at least one of exactly these four reasons: simplifying ordinary agent/operator work; preventing a likely accident; preserving an explicit product/API trust boundary; satisfying a concrete deployment requirement. Name the actual rationale, not root-agent containment.
- Continue to enforce ordinary runtime/data correctness and integrity invariants and explicit product/API trust boundaries. The four-reason test applies only to the hardening proposals described above.
- Preserve external/operator authentication and outbound secret non-disclosure. Trusted agent inspection and root capability grant neither unauthenticated external access nor permission to disclose secrets through UI, API, log, or chat output. Keep protecting known credentials, protected files, and material identified as secret; omitting context does not excuse knowingly exposing a recognizable secret. Do not try to detect otherwise unknown secrets embedded in ordinary text.
- Accept the risk that ordinary product output may incidentally display an otherwise unknown secret to an authenticated, authorized, trusted operator. Opportunistic masking is optional when it is simple and safe and does not require detecting unknown secrets. Do not add code, change the design or architecture, suppress useful diagnostic detail, or block delivery solely to prevent that incidental exposure. Keep existing authentication, authorization, and protections for identified credential fields, protected sources, and known or recognizable secrets; this does not permit deliberate disclosure or extend to public or unauthenticated output.
- Preserve supported provider/OAuth and gateway redirects unless a concrete, independently established product, authorization, or deployment requirement justifies a scoped change and the owner authorizes the compatibility tradeoff. A redirect does not itself authorize sending known credentials to an unrelated destination.

## Operational Workflow

- Issue fixes go through the issue-fix protocol, except a genuinely simple, clearly understood fix that the acting `build` or `plan` primary does directly, without the protocol. Direct work needs no plan, approval, score, checklist, tracker entry, report, or protocol run, and it is not an issue-team lifecycle. Doubt about triviality, impact, remedy, or scope means use the protocol. Direct work keeps focused validation, scoped commits, authentication and secret protection, unrelated-work preservation, and subject-specific rules. For model-facing or ordinary documentation wording, the acting primary invokes the matching author and reviewer in distinct sessions.
- For a protocol fix, first create a design and implementation plan under `docs/working/`, then have the `design-reviewer` subagent review every current plan revision. Critically evaluate its findings and repeat the adversarial review/fix cycle until no confirmed material finding remains. During repeated loops, periodically reassess whether the evolving design remains worthwhile, simple, scoped, and aligned with these instructions; after review closes, always repeat that higher-level assessment before freshness checking or implementation. A salvageable fault restarts the complete design/review loop with precise constraints; a non-salvageable design is abandoned without implementation.
- Coordination: the main batch coordinator follows the `saivage-issue-fix-adversarial-review` skill to launch and track fixers. Each issue-team worker follows its own complete agent body under `.opencode/agents/`. The full maintainer protocol, with the exact cadence, rubric, outcomes, and reporting, is [docs/development/issue-fix-protocol.md](docs/development/issue-fix-protocol.md).
- For batched issues, the main batch coordinator runs one whole `issue-fixer` run at a time: design, review, freshness, the manager handoff and read-only reconciliation. It selects the next run only after the selected fixer has returned, its own launched calls have settled, the repository is stable, and any manager it started has released the lock. Do not start a second implementation-capable fixer, or resume a waiting fixer, while the selected one can still launch a manager. Parallelism remains only where it is noncompeting: a manager's positively nonconflicting source-only developer group. The sole implementation-manager lock remains the safety boundary that serializes each issue's complete mutating phase through required validation, generated artifacts, staging, commits, and stabilization; coordinator sequencing is scheduling discipline, not a replacement lock. Post-manager fixer reconciliation is read-only; a deferred fixer must be continued in its original session by its recorded session ID and revalidate plan freshness under the procedure in its own agent body, as summarized by the protocol document, before another implementation attempt.
- Development-agent routing: the issue team is `issue-fixer` (one issue end to end, including merit, freshness, handoff and disposition; launched only by the main batch coordinator), `issue-designer` (plans), `design-reviewer` (every plan revision; `design-reviewer-secondary` only when a requester explicitly asks) and `implementation-manager` (the sole lock holder; it alone invokes implementation workers, runs required validation and generated artifacts, stages, commits and reports, and authors no implementation). Choose the author and reviewer pair by purpose and consumption, not topic or extension. Ordinary documentation, including technical documentation about prompts, goes to `doc-developer` and `doc-reviewer`. Text that directs model behavior goes to `prompt-developer` and `prompt-reviewer`: instructions, prompts, templates and fragments, agent bodies and descriptions, skills, AGENTS wording, and instructions inside Markdown or executable hosts. Source, configuration, tooling, tests, navigation, generators and non-model-facing source comments go to `code-developer` in an issue run, assigned by the manager. In a direct trivial fix the acting `build` or `plan` primary makes that change itself within its actual edit authority, under the direct exception above. Mixed assets are split into exact sections that run sequentially, and no double review is added automatically.
- Delegate by named role, not by model. Give the role the complete assignment; the harness applies its configuration. A substantive result needs no model metadata. Report an actual invocation failure or material conflict and follow the applicable settlement or stop procedure; do not launch a diagnostic call, fall back, or replay automatically.
- For a direct ordinary-documentation assignment, the acting primary establishes the exact pre-authoring baseline before edits. A commit and path suffice only when the starting text matches; for existing staged or unstaged in-scope edits, identify an already readable exact version or retain and supply the affected section's exact pre-edit text and location. Identify established pre-edit absence for a genuinely new file; an existing untracked file is not absent. Assign `doc-reviewer` that baseline, the review task, exact final files or sections, and one exact repo-relative ignored `docs/working/` artifact path in the named checkout. Carry the path unchanged and establish that it resolves from the reviewer's already-known effective native writer base to that intended file and matches its `edit` allow; naming a checkout alone does not establish the base. An established checkout-root base suffices. If baseline, ownership, evidence or binding is unknown or inconsistent, clarify or stop; do not guess, probe or try a write.
- Inline model-facing wording in executable hosts is authored by the prompt author, reviewed as prompt text, and applied verbatim by the mechanical applicator of its route: `code-developer` in an issue run, or the acting primary in a direct trivial fix. Inline location alone does not make a change an issue run or a direct fix; the triviality test above still governs. The applicator preserves the reviewed meaning. A host constraint or wording mismatch returns to the invoking owner and the matching author rather than being silently rewritten. A primary without actual edit authority for the host does not work around that restriction; it uses task-appropriate build or invocation authority where available, or reports the limitation. In an issue run, source gaps return to the manager for a separate `code-developer` assignment, and design changes return through the manager to the original issue fixer. In a direct trivial fix, the acting primary owns source gaps and host constraints within its edit authority; a design change or uncertain scope means the full protocol applies.
- `prompt-reviewer` checks linkage, positive sufficiency and composition, plus an unconditional final clean-room review after the last relevant edit. `doc-reviewer` independently compares the assigned final ordinary documentation with its baseline and checks it against actual source. Findings return through the invoking owner. Wording findings return to the matching author in either route. Logic or source-fact findings go to `code-developer` in an issue run, assigned by the manager; in a direct trivial fix they are the acting primary's to correct within its edit authority, or go to the full protocol if scope becomes uncertain. Affected validation and fresh final review follow every correction. Author selfchecks and design review do not substitute for wording review. An incomplete review, including a blocker handback or a prevented or stale final clean-room pass, is blocked or pending, not completed or approved.
- Reports serve their recipient. A user reply gives the outcome and any action, decision, or blocker the user needs, and lists paths only when useful to that decision or action. Internal handoffs give the artifacts, exact text to apply elsewhere, and the evidence, effects, uncertainty, and settlement facts the next role needs. Use a responsible role's substantive report for settled facts, by accessible reference where possible; supply changed or otherwise necessary facts directly. Read source for assigned work or independent review, changed inputs, or a concrete gap or inconsistency. Do not repeat a settled check merely to prove it happened, infer an absent result, or treat a past approval as current.

## Commit Policy

- The project owner explicitly grants standing permission to commit and normally push coherent, validated, scoped repository work, including reviewed new files, at stable points without repeated task-specific permission, subject to higher-level instructions and explicit task restrictions. Stable units include completed source or refactor work, finished documentation work, and one logical unit of a larger change; a test pass alone is not a committable unit.
- Do not commit broken, half-finished, or non-compiling states. Run the relevant focused validation (`npm run validate:docs`, focused Jest/Vitest, etc.) before committing when the change type warrants it. Keep each commit focused and reviewable, and write a message matching repository style (recent prefix examples: `docs(...)`, `chore(...)`, `feat(...)`, `fix(...)`).
- Preserve other people's unready work. Never stage, commit, or push secrets, generated or live runtime state, or `docs/working/` artifacts.
- Push normally only to the configured upstream. Report authentication, conflict, remote-ahead, or other push failures rather than overwriting them. Never force push, amend, bypass hooks, change Git configuration, add remotes, rewrite history, or overwrite conflicts.
- Permission to push never authorizes deployment or service action.

## Documentation Hygiene

- Keep working documents such as reviews, redesigns, plans, scratch analyses, and draft proposals under `docs/working/`; these files are local working artifacts and must not be committed to Git.
- Any implementation plan must identify the main documentation updates its planned work requires: each affected main document and the change it needs, as actual implementation tasks. No particular heading or section is required. The working plan itself does not count as documentation.
- After implementation work changes system behavior, update the canonical main documentation (`docs/spec/system-specification.md`, `docs/spec/operator-ui-needs.md`, `docs/spec/operator-ui-contracts.md`, `docs/architecture/system-architecture.md`, and `README.md`) as appropriate so it stays in sync with the code.

## Validation

```bash
npm run validate:docs
npm run validate:routine
npm run validate:ui-smoke
npm run validate:ui
npm run validate:release
```

Use focused Jest/Vitest commands for small changes, then broaden according to risk. Choose the focused check that covers the changed semantic owners and their risk; that is the minimum. A successful worker check may satisfy the integrated check when its relevant inputs are unchanged. The integrating role judges that against the final result, reruns checks whose inputs changed, and adds an integration check where separately changed owners interact. Record each command, its result, its input scope, and whether it was reused or newly run. Unknown applicability is not a pass. Keep failures and timeouts reported even when a later corrected run passes. Broader suites, including the full `validate:*` profiles, follow substantial accumulated work; run them sooner when the model judges the risk warrants it. No approval or cadence is required. A focused pass never claims full-release validation. Named profile and CI requirements, and subject-specific security, authentication, and persistence checks, keep their meanings.

## Shared Skills

Keep reusable project workflows in one tree at `.opencode/skills/<skill>/SKILL.md`. This is the owner-authorized Saivage v3 exception to the inherited `/home/salva/g/ml/AGENTS.md` convention for child projects. Workspace-global skills and other projects' locations are unchanged.

- OpenCode discovers the project tree natively by searching upward from the active directory. Use the `skill` tool to load an applicable workflow by ID. A later explicit definition with the same ID can override native discovery.
- In GitHub Copilot, read and follow the matching `SKILL.md` manually; its documented discovery locations do not include this tree.
- Use the same files across tools rather than adding a symlink or a duplicate skill tree.
- Any agent authoring, editing, or reviewing prompts, templates, or agent instructions outside the canonical issue-team bodies must read and follow `saivage-prompt-authoring` before the work, including its final clean-room pass after all edits. The canonical `prompt-developer` and `prompt-reviewer` bodies carry their complete procedure and do not require loading that skill.

Current high-value skills include:

- `saivage-development-validation`: validation after Saivage v3 code, docs, UI, API, or deployment changes.
- `saivage-lxc-operations`: LXC operations for Saivage v3-relevant deployments such as the v2-on-v3 harness, GetRich v2, and Pueblicos.
- `saivage-project-reset`: reset target projects managed by Saivage v3 deployments, such as GetRich v2 or Pueblicos.
- `opencode-skill-authoring`: create or revise project OpenCode skills under `.opencode/skills/`.
- `saivage-prompt-authoring`: mandatory composition-aware prompt/instruction authoring and review, including a final clean-room pass.
- `saivage-issue-fix-adversarial-review`: main batch-coordinator skill only; it launches and tracks fixers. Issue-team workers do not load it. The canonical maintainer reference is `docs/development/issue-fix-protocol.md`.
- `saivage-todo-protocol`: track work items through their lifecycle using `docs/working/todo.md` and `docs/working/done.md`.
- `saivage-v3-mailbox-submit`: submit proposals to the v2-on-v3 harness mailbox.
- `iterative-dual-llm-review`: heavyweight systematic review workflow when explicitly requested.

## Engineering Priorities

Clean, simple architecture and code are the top priority. Prefer the design that
makes the system easier to understand and change, even when that requires a
large or cross-cutting refactor.

- No backward compatibility. Breaking internal or external APIs is acceptable when it produces the correct current design.
- No bridge, adapter, shim, migration, dual-path, or legacy-normalization code in Saivage core or packaged utilities. Update all components and call sites to the current API instead. Explicitly requested external migrations follow the Storage Policy below, outside the product.
- No over-engineered designs. Keep abstractions minimal, direct, and justified by current behavior.
- Think holistically. Fix root causes across the relevant subsystem rather than adding local band-aids.
- Be brave with refactors. Do not choose small/easy changes merely because they are easier if a broader change is the right fix.
- Remove dead code aggressively. Do not preserve unused paths, deprecated overloads, or legacy fallbacks.
- Changeset scope discipline — keep each changeset to the smallest coherent unit that delivers the intended behavior change and leaves the system in a working state.
- For future workflow-profile edit requests without named profiles, target only the actual default selected by `DEFAULT_SYSTEM_TEMPLATE` in `src/config/system-templates/registry.ts` (currently `classic-typed`); requests naming profiles target only those profiles, and nondefault changes require explicit owner scope. Do not automatically mirror or normalize changes or invoke a parity exception. Isolate effects of shared hosts, configuration and generators to authorized profiles; if that cannot be done within scope, return the precise conflict for owner direction. Genuinely shared fixes stay within their authorized shared contract and do not authorize general cross-profile expansion.
- Necessary correctness and error handling stay in the minimal coherent fix, including uncommon failures; rarity alone never justifies omitting them. Defer only optional specialized recovery, optimization, and non-essential robustness (for example corrupted-file recovery) to separate changesets, and call each deferred follow-up out in the plan. A broad, safe stop, refuse, or report path may cover a family of failures when it satisfies the affected contract. Coarse handling keeps failures visible, reports known effects and uncertainty truthfully, and never swallows errors, fabricates success, treats uncertainty as no effect, or replaces required behavior merely because it is simpler. Within existing subject boundaries this creates no recovery framework, registry, exactly-once or stronger guarantee, proactive validation inventory, or detection-before-use requirement; fatal publication-uncertainty, authentication, and secret-protection rules remain controlling.
- For loss-tolerant advisory or observational behavior, prefer simple owner-local operations and later fresh observation or ordinary recovery over exactly-once guarantees, retries, acknowledgements, registries, or race restabilization; this never excuses stranded owners, unmatched canonical history, incorrect known effects, unauthorized actions, or secret disclosure.
- Expand scope only when a deferred item would block the core change or leave the system unsafe. This complements, and does not weaken, the root-cause and brave-refactor guidance above: fix the needed change fully, but do not pad it with extras.
- Accepting an evidenced defect does not authorize its suggested remedy. Evaluate changes against the original evidenced need. When an introduced mechanism causes a problem, consider removing it before adding machinery to sustain it.
- Obtain an owner decision before strengthening product guarantees or removing unrelated capabilities beyond the authorized scope. General engineering slogans do not authorize those tradeoffs; ordinary implementation and refactoring choices within established requirements remain autonomous.

## Storage Policy

### Durable format versioning

For every on-disk shape or meaning/interpretation change requiring migration of
retained state, increase each affected existing family discriminator in the same
coherent source changeset. Include nested payloads, selection/link/provenance and
layout semantics; even optional additions can be incompatible with strict old
consumers. API/UI-only changes and refactors preserving durable contracts need no
bump. Update owners, producers, strict consumers, tests/fixtures and canonical
format/adoption docs together. Format identity is not mutable card/record revision,
conversation segment ordinal, UUID selection identity, package version or an
unrelated API version. Do not bump unrelated families or describe a shared envelope
discriminator as independent per-family numbering.

A new durable family declares an explicit initial version at its owning contract;
do not relabel an existing incompatible family as new to evade its bump. Raw
artifacts selected by a versioned owning descriptor (for example format-5
conversation PNG selections) use that identified descriptor contract/version,
without artificial wrappers or a global registry. Existing unversioned inputs are
not retrofitted by this policy; a future incompatible change must establish their
explicit owning format contract as part of that change.

Related incompatible edits may share one bump only within an explicitly named
unreleased cutover whose source/target contracts and accumulated changes are
documented and whose target is evidenced not deployed. After deployment, further
incompatibility requires another bump. Unknown release/deployment applicability,
repository HEAD or absent tags do not prove unreleased status: resolve applicability
before relying on this exception, otherwise use a fresh bump.

With implementation, update the [durable format reference](docs/architecture/durable-format-changes.md)
with affected family/discriminator, old→new (or new-family initial version), source
release applicability, concise change/adoption consequences and evidence. Preserve
historical equal-number incompatibilities honestly; invent neither retrospective
bumps nor deployment dates. The reference is a bounded source-contract record,
not a supported-version matrix or installation inventory.

Runtime remains singular and strict: no registry, startup detector, format probing,
dual reader, compatibility fallback, core/packaged migration or implicit reset.
Versions are necessary change labels, not proof of whole-project compatibility.
External migration still requires the explicit owner request and full offline
gates below; reset, repair and deployment permissions remain distinct. Adopting
this policy alone changes no durable contract or discriminator.

### Coarse loss-tolerant repair ladder

Prefer coarse, simple handling over preservation machinery. Interruption may lose routine queue/draft changes or potentially days of conversation interactions; explicitly consented catastrophic card discard can lose all own data and descendant reachability. A fresh backup preserves evidence, not correctness, availability, or a small loss bound.

1. Ordinary growing-file consumers validate the complete retained prefix and automatically truncate only an identifiable unterminated final suffix. Complete malformed data remains strict; no healthy prefix rewrite.
2. Strict startup consumes the current linked card graph, not unconsumed old card predecessors. Required indexes, current sessions/evidence, records and app log retain their owning consumption scope. Missing required Analyst/card indexes and missing selected segments fail; valid empty indexes and genuinely absent lazy Oversight remain legitimate. No readiness or provider work follows failed admission.
3. Existing Supervisor startup/Run and exact-session semantic closings remain unchanged. They do not replay effects. The repair CLI does not append closings, launch work, or restart.
4. Only stopped, lifecycle-excluded, freshly backed-up, explicitly consented `saivage repair` may consume exact previous slots and fresh-publish selections, or roll back to the immediate wholly valid indexed conversation predecessor. No head regeneration, history discovery, scans, bulk rewrites, compatibility, automatic rollback, or generic recovery machinery.
5. Only independently unusable current AND previous card selections permit separately confirmed `--discard-card`. Record-only damage never qualifies. Strict ancestor membership is required; project type is fixed, non-root `--card-type` is explicit operational input checked against compiled parent permissions and the depth-twelve leaf rule. Move only exact own `card-head.json`, `card-head.prev.json`, `card-history`, `mailbox`, `records`, `conversations` wholesale into a fresh `.saivage/repair-attic/<UUID>` without inventory. Never move `children` or rewrite other cards. Recreate synthetic `runtime:repair` FAILED v1, fresh identities, empty membership and pending notifications, accepted loss status and all required bootstrap placeholders, and empty configured card sessions. This is the sole procedure-owned synthetic/wholesale-attic exception, not orphan adoption or membership fabrication. Unlinked child namespaces remain ignored forever.
6. CLI decisions use pure shared byte/schema/semantic inspection. Before inspection acknowledge the successful complete fresh stopped-project backup; before effects publish an external report and obtain exact consent, then recheck observed bytes/absence. Current torn-tail repair is reported truncation only. Previous-index restoration publishes first, then truncates the reported now-current tail; historical rollback candidates must validate wholly and are never truncated to qualify. Refusal leaves candidate bytes untouched. Known partial effects are reported only after success; first failure stops, without retries or compensation. Move/publication/truncation uncertainty is fatal before reads, writes, logging, report update, descriptor cleanup or lock/prompt release.

The operator flow is strict failure → stop/disable restarts → positively verify no owner (separate authorized exact abandoned-lock handling if needed) → fresh complete preserved backup → exact inspection/report/consent → repair → separate restart. Every pre-existing lock blocks repair. Unsupported state may require a separately authorized whole-generated-state reset. Normal Files omits/refuses attic, including resolved aliases, before content inspection; reset does not delete this separate retained subtree. FAILED blocks direct activation only while FAILED: a later explicit healthy-ancestor Run can let its active Planner reopen the synthetic child to CHANGED and execute unchanged placeholder requirements. Replacing lost requirements first is recommended, not enforced.

For normal Saivage operations, the following storage rules include the narrowly stated repair-ladder exceptions and the explicit work-GC exceptions below. Repair permits exact previous-selector restoration, indexed conversation rollback, reported current-tail truncation and eligible synthetic card discard/attic moves. Neither procedure authorizes external migration or broad orphan handling. Explicitly requested external migrations have the separate boundary below; no ladder step changes. Ordinary monotonic membership remains unchanged; only restored actual prior membership or eligible synthetic empty membership may unlink formerly selected descendants.

### Explicit work garbage collection exceptions

Only explicit work GC may inventory approved ordinary temporary,
command-scratch, capture and stash namespaces under `.saivage/work/`, using yielding
synchronous I/O and call-local candidate/mark sets. Inventory is not deletion
authority. With a live server, one private Supervisor hold requires actual project
parking or genuinely stopped execution and accepted Analyst/external/Oversight owner
settlement. Unresolved native source ownership refuses collection; source-write
guards remain unchanged. Without a lifecycle owner, only a missing lock permits GC
under the existing bound lifecycle lock, after exact interactive confirmation
`GC OFFLINE QUIESCENT <canonical-project-root>` that the service is stopped, restarts
excluded and all managed/unrelated writers remain quiescent throughout. Disclose
irreversible deletion and destruction of needed data if writer exclusion is mistaken;
a missing lock alone proves no containment. Dead/malformed/indeterminate locks refuse,
never permit takeover. Both entries use fresh GC-only owner projections, not an
integrity audit: follow current committed card membership and selected current
records and conversations, and fold execution evidence only as needed to identify
unfinished selections. Check current family discriminators, identities, selection
paths and values needed for traversal or protection. Required unreadable, syntactically
invalid, ambiguous or malformed selections refuse before deletion; irrelevant malformed
fields need not refuse. Do not traverse predecessors or old segments, reconstruct
history, or validate unrelated provenance, hashes or native evidence. Current conversation
and execution JSONL framing, row classification and required associations must be
decodable; a torn or invalid required envelope refuses without truncation. An unknown
row kind that could carry references refuses. Ordinary consumers remain strict. Mark only
current semantic roots: live card content and pending notification bodies; selected
record baseline, open draft and latest accepted content; the current conversation
segment's owning effective summary, retained protected instruction contents and
semantic source-row payloads; unfinished execution selections; and existing
process-owner and operational protections. Historical content, internal observations
and producer provenance alone do not retain attachments or authorize producer-history
joins. The project notice feed, selected notice blocks and session cursors are
not retention roots. Advisory references, whether explicit, structured or inferred, protect
only concrete files or subtrees under `.saivage/work/cards/<valid-card-id>/`,
regardless of age. A specific card's root and its reserved `tmp`/`processes`
roots may scope matching but do not mark their subtrees. Purpose directories
and specific descendants of the reserved roots can receive marks. Global stash
and captures receive no advisory protection, even from current exact URLs or
aliases. They are ineligible for GC regardless of marks. Operational inputs,
unfinished execution selections and process-owner protections retain their
existing root/file/subtree authority. An actual operational root or uncertain
process owner can protect all work; advisory references cannot.

For every online or offline preview (implicit or explicit), offline file listing
and fresh delete, select only regular files whose physical work namespace belongs
to a reached live card with current status exactly `done` or `cancelled`. This
includes `project` as a card. There is no wider mode. Apply this gate only at
final selection. Keep project-wide inventory, marking triggers, traversal and
required checks even if all old files are global or belong to excluded cards.
Excluded cards and global sources can still protect another card's work.

After tombstone handling, project each reached live card's selected
`artifact.card.lifecycle.status` with `cardStatusSchema` in the existing fresh
read under the settled hold or offline exclusion. Consume no other lifecycle
field for GC. Missing, malformed or unknown status at use refuses before selection
(`collection_failed`, null result, subject to cancellation precedence). Never
infer status from a path, ancestor, runtime state, terminal predicate or preview.
Pair that status once per owner in the call-local projection with its horizon:
the minimum current effective compacted-genesis
timestamp across the unique configured card-session agents selected by compiled
workflow node states. An empty agent set, established empty session
or ordinary uncompacted genesis means no horizon and retains the entire card work
area. A missing required index or malformed required selection refuses; optional
global Oversight absence remains legitimate. Do not search older segments.

Preserve empty and all-recent inventories' no-mark shortcut and genuine whole-work
early exits. Never select from a partial projection. Classify each processed file
once in mtime/path order, using the first applicable rule:

1. Whole-work protection counts as `retained.protected`. Otherwise, when marking
   was unnecessary because all candidates are at or after `before`, count `retained.recent`.
2. Count global/non-card work as `retained.protected`. Count an absent card owner
   (unreached or tombstoned) as `retained.opaque`; its work grants no authority
   to inspect persistence. For reached owners count `retained.protected` for any
   nonqualifying status, resolver protection, absent horizon or mtime at or after
   the horizon. Policy exclusions create no resolver mark or `first_global_protection`.
3. Count mtime at or after a supplied `before` as `retained.recent`. Omitting
   `before` removes only this cutoff. Use mtime for age, not ctime or access
   time. For remaining files check fresh identity (including ctime),
   then inclusive minimum file size, then target. Only surviving files may enter
   selected paths, effect counts or unlink. Include all observed logical bytes
   in remaining and shortfall calculations; the target may be unattainable.

Treat non-shell content as advisory. In prose, infer only complete slash-bearing
native paths or supported filesystem locators, including in quotes, backticks and
Markdown destinations. Bare filenames and naked wildcards are not prose references.
Keep bounded structured whole path values (including basenames), arrays, nested
JSON, literal and named-value wrappers, and explicit pattern carriers. Treat
non-filesystem URLs as units; consider independent references in decoded query
values, not in the server pathname.
Exclude shell syntax by its source: omit `run_command` arguments' `command` while
retaining `cwd`; omit compiled `shell.run` action `config.script` including its
literal wrapper for both node actions and `afterActivationCommit`, while retaining
cwd, artifacts, env literals and operation inputs including literal `inputs.args`.
For unfinished executions extract only selected artifact/capture paths, not shell
scripts or launcher argv. Preserve non-shell executable dependencies, including MCP
stdio command and argument values. In records, messages, summaries, retained
instructions and process output, mask explicitly shell-labelled Markdown fences
(`sh`, `bash`, `shell`, `zsh`, case-insensitive first info token), using matching
fence delimiters; an unclosed such fence masks its remaining body. Preserve surrounding
prose, unlabelled and non-shell blocks, inline backticks and the same behavior in
nested decoded text. Unlabelled text is not classified as shell: its ordinary lexical
references can still protect files. Do not infer shell source from a field name alone
or use a general shell recognizer. Preserve operational inference, including
whole-value filenames and recognized argument and environment dependencies in
their applicable execution bases. Commissioned Git source roots remain filter
inputs, not exact directory selections that can blanket-protect work.

Mark explicit and recognized inferred references from those roots, then recheck
each exact candidate before unlink.
Unknown ownership or surviving-writer footprint requires retention/refusal.
Take exact addresses and pathname matchers from their owning source slots once,
apart from independent content. Interpret whole native addresses literally and
decode exact locators once, keeping decoded punctuation literal. Logical record
addresses do not name work. Apply the same advisory bases to conversation tool
suggestions as to other content; GC interpretation does not change tool admission
or project-relative tool execution paths.
The pattern slot of a logical `record:///` glob call supplies neither a work
matcher nor an exact mark; keep independent content. In structured content and
filesystem glob calls, a whole canonical `cardwork` pattern is an exact address,
independent of the search directory. Apply the concrete in-card mark rule to
explicit grep paths and glob search roots that are files; a glob directory
supplies scope, not a subtree mark. An omitted path supplies no subtree mark.
Grep's content regex is not a path reference, and `include` does not narrow an
exact grep path mark. Calls, failed results and complete untagged displays give
suggestions, not required addresses. Interpret displays as received, preserving
bounded locator and applicable literal native meanings without guessing original
bytes or reconstructing fragments.

Treat each successful save receipt address as advisory even with
`context_policy.settlement_origin: executed`. Evaluate `write`'s `data.target`
and, in `webfetch`'s `workspace_file` branch, `data.saved_as` and
`data.write.data.target` independently; the two need not agree. Skip missing
or non-string values and malformed or wrong-scheme `cardwork_url` values
without fallback. Keep every independently bounded mark from other slots and
content, and retain a bounded lexical mark even if alias resolution fails.
Unbounded suggestions add no protection and cause no refusal. Never infer a
prefix, suffix or fallback base from an unresolved expression or explicit scope.
A broken current receipt can leave otherwise eligible work unprotected and
subject to irreversible deletion. An absent suffix below a known ancestor is
not itself unresolved. If a recognized operational dependency cannot be bounded,
refuse before selection with `reference_scope_unresolved` and a null result
unless `cancelled` takes precedence.

Use only the originating card's native work root and its `tmp` as implicit
advisory bases. Global sources have none; the `project` card is not a global
source. An explicit native `.saivage/work/cards/<literal-valid-card-id>/` prefix,
optionally preceded by `./`, uses the project root once. Do not reinterpret a
rejected project-work expression as card-relative. Bounded absolute paths,
supported locators, metadata-resolved aliases and parent components from an
actual base can name another specific card, including from global content with
an explicit anchor. Evaluate bounded lexical and resolved spellings separately;
map the actual card tree back to the inventory when the project root is
alias-spelled.

For a relative structured matcher, use `directory` when supplied, otherwise
`cwd`; for a relative exact structured address, use `cwd` independently of
`directory`. For that input, do not fall back from an unresolved explicit
scope or retry with implicit bases if resolution from `cwd` leaves the
effective address or match scope outside a specific card. Resolve independently
explicit addresses and patterns on their own bases, even for global sources.
Keep the owning rules for conversation tool slots.

For advisory patterns (structured `pattern`, qualified wildcard paths and
same-line quoted `directory`/`pattern` pairs), compose the fixed directory prefix
before the first wildcard against each applicable bounded lexical and resolved
base. Resolve the effective directories and admit only inventoried subtrees in
specific card areas. The fixed part must identify the card; a wildcard cannot
select it. The remaining matcher suffix matches inventory names, not filesystem
navigation. In owned native matchers, preserve percent and substitution-shaped
bytes. For legacy inferred scoped wildcards, decode once before splitting and
check the whole decoded expression for unresolved substitutions.
For both candidate precheck and inventory count, match the remaining pattern
against the name relative to the effective scope, normalizing `\` to `/` in both
the pattern and relative name. This normalization does not apply to whole native
addresses. After normalization, `globToRegExp` treats `*` and `?` as single-segment
wildcards and whole-segment `**` as spanning levels; other characters are literal.
For advisory globs, restrict visits in both the candidate precheck and entry
count to the admitted inventoried subtree ranges, with no full-range fallback.
Keep inventory project-wide and operational matching unchanged. Start counting
only if a file candidate not already covered by resolver marks has mtime
strictly below `before` when supplied and matches directly or through an
ancestor within scope. Neither owner eligibility nor horizon filters this
precheck or the count. Count distinct
matching ordinary entries across effective scopes before deciding which can
receive marks.
Include matching recent, already protected and administrative entries, but not
the scope directory itself or entries outside the scopes. Count a directory's
descendants only if they themselves match. Zero matches add nothing. At one to
fifty, mark only matches eligible for protection under the reference's own
authority; a marked directory protects its subtree. At fifty-one or more, the
glob contributes no marks. Independent protections still apply. A separately
authorized delete can irreversibly remove needed eligible card work introduced
with preserved old mtime or referenced only by history, excluded shell syntax or
discarded suggestions such as bare filenames, naked wildcards and unbounded
suggestions. Code rollback cannot restore deleted bytes. GC leaves canonical
histories unchanged except for the project notice publication below.
Even complete displays may lose original bytes to
normalization, packing or redaction. A broad or missed match can also expose
needed work; infer no lossless, error-probability or age-based guarantee. This
exception does not weaken ordinary consumer validation, writer exclusion or
candidate checks. Keep directories. Default/explicit dry-run uses
the same selection without collector file effects; offline preview does publish/release the
lifecycle lock and prints its result only after successful release. Delete is
irreversible and has no lossless guarantee. GC has no elapsed deadline or duration
guarantee; cooperative cancellation settles the collector before hold/lock release.
Only an originally running hold may restore its same Run; paused/stopped stay so.
No startup/automatic cleanup, saved selection, additional lifecycle lock, registry,
retry, rollback, canonical repair or orphan adoption is authorized.

Stop deleting on cancellation or the first failure. On completion or ordinary
interruption, while still under the hold or offline lock, publish one project
notice envelope only if there are confirmed deletions. Summarize only that
confirmed prefix, once per physical owner card, counting a file only after
unlink, parent directory fsync and close all succeed. GC reads the feed only
for this publication, strictly and without truncation. Report a known publication
failure as interrupted, preserving confirmed effects and the first ordinary
failure. Any deletion or publication uncertainty is fatal immediately, before
any further operation, including prefix publication, reporting, cleanup or release.

Separately, this GC alone may list names one level deep in record roots of freshly
canonically reached active cards. Filter before metadata/content access: only exact
`record-<stem>.json` names with `[a-z][a-z0-9-]{0,63}` stems, valid `<stem>.md` record
names and exact filename round-trip qualify. Project each matching current head's
owning identity and selected baseline/draft content and accepted selection; read only
the exact latest selected accepted artifact for its identity and content. Check required
bootstrap names from the names pass. Missing or malformed required selections refuse;
do not walk accepted predecessors or validate unrelated record fields. This never permits card/accepted-history sibling
discovery, previous-slot reads or a durable record catalog. Both GC traversals may
encounter and immediately skip reserved `.saivage-tmp` names, but never inspect,
count, report, reuse or delete their entries. Attic, backups and unlinked persistence
namespaces remain untouched. Exact recognized reference aliases may be resolved by
metadata only, without outside-work enumeration or content search.

### Direct persistence rules

- This policy governs Saivage-owned durable application and runtime persistence. It does not constrain target projects, MCP integrations, external tools, or use of SQL as a language when SQL is not being used as a Saivage persistence backend.
- Every database persistence backend is forbidden for Saivage-owned durable state, including SQL, embedded, document, key-value, graph, and other database forms. Saivage durable state selected for persistence must be stored as ordinary files.
- Saivage persistence is direct stateless synchronous file I/O performed by the domain or actor owner. Reader-local indexes may validate and project one direct read, then are discarded; they never authorize a later write. Explicit work GC alone may retain its call-local inventory/marks as specified above, with fresh at-use deletion checks. Do not introduce persistence lifecycles, health latches, generic stores or repositories, queues, registries, subordinate locks, generations, currentness protocols, or other storage coordination machinery.
- Keep project notice progress in one lazy `notice-cursor.json` per exact conversation session. At logical primary selection, verify any cursor's session, sequence and notice ID against the exact applicable row in the freshly read `.saivage/agents/project-notices.jsonl`. Only the owning session may replace its cursor, after persisting a valid primary message or tool turn and before handoff, with the last position newly selected for that invocation. A known prepublication failure leaves the completed handoff intact and can cause repeat presentation; publication uncertainty remains fatal. This is presentation progress, not an acknowledgment, conversation selector, write authority or registry.
- A growing Saivage-owned JSONL file is append-only. Each logical append is exactly one newline-terminated physical line containing one strict, versioned, type-discriminated envelope with a non-empty `rows` array in semantic order. An owning reader may truncate only an identifiable unterminated final suffix of the exact canonical JSONL file. Ordinary owning consumption rejects every complete malformed envelope, unsupported version or type, invalid row, and other complete malformed exact canonical data; it is never normalized, prefix-salvaged or rewritten. Explicit work GC alone uses the bounded projection above and refuses invalid required framing without truncation; it does not certify ignored fields. Only the explicit repair ladder may move an exact corrupt selected body or wholesale eligible card-owned root into attic; complete corruption never qualifies as a torn tail.
- Replacement and first publication use one fresh random UUID same-directory temporary path opened exactly once with `O_CREAT | O_EXCL | O_WRONLY`. Write and `fsync` the temporary file, rename it over the one target, then `fsync` the parent directory. A collision or any other error fails directly. Never retry, choose an alternate name, inspect, scan, clean, reuse, validate, warn about, quarantine, or delete a temporary path; a crash-left temporary remains a harmless noncanonical orphan ignored forever.
- Every card head, authored-record head and conversation index publication maintains one deterministic canonical sibling previous slot: `card-head.prev.json`, the injective record-head filename with `.prev.json` suffix, or `index.prev.json`. For owner-established current state: exact `unlink(prev)` (only that unlink's `ENOENT` is accepted), `link(current, prev)`, parent-directory fsync, then existing fresh-temp current replacement. Owner-established initial absence clears that exact slot, fsyncs the parent and skips link; never infer initial mode from a failed link. No previous bytes are read during normal publication, startup or runtime; no copy fallback, retry, scan, cleanup, or degradation is allowed. Unlink/link errors propagate directly; slot directory-durability failure and ordinary replacement uncertainty reach the fatal boundary before any follow-up. This is not transactional: interruption may leave no previous selection or prev equal to current, and in-place inode damage affects both links. Only the stopped, lifecycle-excluded, freshly backed-up, explicitly consented exact-target repair CLI may consume that previous slot and fresh-publish selected content; never rename prev over current or regenerate heads by discovering disk history. Queue-only previous selections may still select the same broken artifact.
- Card and authored-record heads require a fresh random `head_id` UUID on every publication, including queue-only, draft, tombstone and future restoration publications. Current selection/freshness stamps pair that exact identity with displayed mutable revision; equality of a numeric revision alone is not currentness. Read models, tool observations and reviewer snapshots preserve the exact selection identity. Immutable source provenance stays unchanged, historical selections have no current head identity, and old authored review text is not a new verdict. No registry, generation protocol, remembered admission or carried write authority is introduced. The pre-policy adoption retained outer format 1 despite incompatibility; this historical exception is not permission for future version reuse. Adoption of this strict required field follows the incompatible-adoption decision below, with no missing-field compatibility path in Saivage.
- All Saivage file and directory creation, replacement, append, `mkdir`, and lifecycle-lock creation uses ordinary Node defaults filtered only by the process/user umask. Supply no mode argument, mode option, or default override, and perform no permission enforcement, mode probing, `chmod`/`fchmod` repair, or umask orchestration.
- **Standing orphan-simplicity review gate:** harmless noncanonical files and directories left by interrupted publication remain ignored forever during normal operation. Apart from the explicit GC names-only encounter-and-skip exception above, startup, runtime, and review code must never discover, classify, inspect, selectively clean, delete, reuse, warn on, quarantine, or repair them. Reviews must reject orphan or allocation scans, aggregate validation, startup cleanup, restabilization, adoption, and every other mechanism that handles such orphans. Exact canonical state remains strict. The separately consented repair ladder permits only exact identified corrupt canonical-path moves and the six wholesale own-root discard moves, never inspection or adoption of attic, temporary or unlinked child contents.
- Card identity is the fixed root `project` or `card-<segment>[-<segment>...]`, with one to twelve lowercase alphabetic segments. A child created at resulting depth twelve must select a compiled card type whose `permittedChildTypes` set is empty. After the exact parent read, resulting depth above twelve is rejected before ordinary parent workflow admission and before namespace claim or any other write effect; in-limit ordinary admission and child-workflow resolution precede the depth-twelve leaf check, and that complete initial sequence precedes every namespace/write effect. Each child-creation call starts at parent-local segment `a` and derives each exact candidate namespace directly. Exclusive candidate `mkdir` success is the sole claim; only that `mkdir` returning `EEXIST` advances through the spreadsheet sequence (`a` through `z`, then `aa`, and so on). Never inspect or enumerate a collided candidate or siblings, and never derive allocation from parent history, active children, positions, discovery, scans, adoption, cleanup, or reuse. A successfully claimed namespace remains consumed even when later publication or linking fails, and incomplete or unlinked namespaces stay ignored forever. Canonical membership exists only after complete initial publication and one parent immutable version adds the child to both monotonic `child_membership` and complete `active_child_order`, followed by parent head selection. The two arrays always contain the same IDs; retained tombstones remain in both, while filtering `active_child_order` through exact live child projections is the sole semantic sibling order.
- Card state/history/tombstone uses one exact card-owned replaceable head selecting an immutable ordinary snapshot or tombstone predecessor chain. The same head jointly selects ordinary history, lifecycle, current mutation revision/time, and ordered current-only pending mailbox UUID references. Authored records use exact record-owned replaceable heads jointly selecting the latest immutable accepted predecessor chain and sole current draft, with mutable record revision. These minimal domain-owned selectors are application data, not admission registries, commit-intent manifests, generic stores, or persistence coordination. Publish immutable documents completely before selecting them in the head; only head selection grants current authority. Heads and pending selections have no predecessors; immutable ordinary/accepted predecessors are retained history, never recovery fallback. Delivered, cleared, and unselected immutable files remain physically present, ignored forever and unaddressable through supported APIs. Normal card and session operations derive exact paths from committed identities and references; they never enumerate child, version, slot, session, or temporary siblings. A retained tombstoned child link terminates traversal. Explicit work GC's current-selection projection is limited to the exception above; it does not replace ordinary strict consumption.
- Replacement, append, truncation, and lifecycle-lock publication errors may be outcome-unknown. They authorize no follow-up read, retry, rollback, replay, reconciliation, effect, descriptor cleanup, or artifact inspection. The only write repetition is a call-local first-write `EINTR` that proves zero transferred bytes; positive short writes advance only through the unsent suffix. Unknown or potentially committed bytes are never resent. Lifecycle-lock exclusive creation is a known committed empty canonical namespace effect; its first record write may repeat only under the same proven-zero-transfer rule. Multi-root deletion freshly preflights the complete linked active subtree union and publishes in deterministic child-before-parent order, sorting disjoint roots and active siblings by code-unit card ID. Publish each tombstone artifact before its selecting head so every possible committed prefix remains valid.
- Application-built or custom transaction and primitive-layer recovery protocols are categorically forbidden. Do not build write-ahead logs, journals, two-phase commit, commit manifests, multi-file or cross-line coordination, generic recovery engines or orchestrators, transaction emulation, persistence queues, writer registries, generic ledgers, or equivalent machinery. This prohibition does not remove the Supervisor's specified best-effort, loss-tolerant full-chain card recovery. One Supervisor-owned operation runs during fresh server startup after lifecycle exclusion and required configuration/canonical admission, before publishing usable stopped runtime, readiness, or operator admission, and during an explicit Run when same-process containment has left a durable running chain. It strictly selects the complete canonical linked running set, rejects branching or discontinuous topology, and processes selected cards leaf-to-root: stabilize only that card's configured card sessions, then immediately publish that card's stopped ordinary artifact and selecting head before advancing to its ancestor. Startup leaves execution stopped and creates no activation owner, provider invocation, tool replay, or automatic Run. Ordinary Stop and application close remain containment operations; they do not perform full-chain corrective settlement. Recovery uses strict canonical reads and only the existing exact-owner permission to truncate an identifiable unterminated final suffix of remaining growing JSONL families. It never rewrites an append-only body, skips or repairs a complete malformed envelope, discovers orphans, inspects an uncertain result, or retries a publication. The first recovery failure ends that attempt; publication uncertainty reaches the fatal boundary before any follow-up read, write, halt, or cleanup. A genuinely new process may freshly consume a valid committed partial prefix without any lossless or exactly-once guarantee.

  Settle only the outstanding suffix of a strictly valid final tool group: all 1–16 calls declared together, then a contiguous prefix of their results in call order (possibly empty), then EOF. Preserve that prefix. If any calls remain unanswered, append one permanent uncertainty-only failed result per unanswered call in a single append, in call order, using each call's original identity, position and stored policy. Never replay or resume calls or infer execution, nonexecution or effects from missing results or child state. Reject incomplete declarations, gaps and nonfinal outstanding calls. In Supervisor chain recovery the entire group must belong to the latest interrupted activation; close the suffix before the existing recovery notice, even if the last recorded result succeeded.

  At actual use, the exact card-session owner may close that suffix only in the configured session selected for imminent activation, before publishing the new activation. In an already-running server the configured global Analyst owner may do so for a newly admitted ordinary explicit submission immediately before publishing its fresh ingress. Neither path adds a recovery notice or scans other sessions. Confirmed restart, live Oversight, ordinary reads, Stop and repair do not authorize suffix settlement. Publication uncertainty permits no follow-up.

  At fresh server startup, after lifecycle exclusion and required configuration/canonical admission and before usable stopped runtime, readiness or operator admission, the configured global owners strictly consume the required Analyst conversation and, only if its exact index is established, the Oversight conversation. Each owner closes its own outstanding suffix, if any, as above. An absent Oversight index stays absent. This adds no global recovery notice or new ingress and starts no provider or tool work. Existing startup/init consumption remains unchanged in breadth, including all admitted card-session current conversations and provider evidence, configured global evidence, the shared app log, and existing card, record and configured-index admission. Every existing exact owning read retains complete consumed-state validation and its permission to truncate only an identifiable unterminated final suffix after complete retained-prefix validation, including for consumed stopped-card streams. The interruption-suspect set of configured sessions on the linked running chain, configured globals and app log does not authorize skipping other existing reads or adding corrective appends to non-running card sessions. At startup only the shared Supervisor chain operation may settle card sessions. CLI init gains no corrective settlement, and ordinary poststartup strict consumption is unchanged. No registry, remembered admission, scan, journal, replay or lossless recovery guarantee is introduced; publication uncertainty permits no follow-up operation or cleanup.

  The Supervisor remains the sole broad card-chain recovery owner; startup and same-process Run share that one operation, not independent repair implementations.
- The runtime lifecycle lock remains the exceptional process-exclusion boundary; it is not application-state persistence or same-file write coordination. Read-only classification has exactly `missing`, verified `live`, positively verified `dead`, `indeterminate`, and `malformed` outcomes. `indeterminate` covers failures or denials that prevent proof of ownership and is never reported as live; malformed and indeterminate observations fail closed. No classification authorizes automatic lock removal or takeover.
- CLI `status`, `pause`, `resume`, and `stop` delegate only for a verified live lock record and only through that record's published non-null control endpoint and auth mode. A null endpoint has only the generic result `active lifecycle owner; runtime control unavailable`; do not infer or add a lifecycle phase. Never rediscover endpoint or auth authority from configuration, flags, environment, defaults, or current process state, and never fall back after delegation or authentication failure. Runtime-control CLI commands do not read or mutate runtime state offline.
- For a missing or positively dead owner, `status` succeeds with stopped/no-live status and `stop` succeeds with the already-stopped, not-contained result; `pause` and `resume` fail because no live runtime exists. Dead-lock results also direct the operator to manual abandoned-lock repair. `indeterminate` and `malformed` fail closed without REST or file mutation.
- Public server restart remains a distinct confirmed `restart_server` operation available only when the verified live owner publishes bearer authentication and operator authentication is enabled. Ordinary project Stop remains `stop_project`, is available under both disabled and bearer runtime auth, and neither disposes nor restarts the server.
- Saivage core, packaged utilities, runtime/startup/init/reset/repair and ordinary deployment contain no migrations, old-format readers, format probing, normalization, dual paths, bridges or compatibility fallback. Runtime accepts only its exact current contract; old or mixed state remains a stopped blocker. Equal envelope versions do not prove compatibility. Reset is a separately consented destructive alternative, not implied by deployment or migration. An explicit operator-invoked reset may delete an entire generated persistence root wholesale without inspecting, classifying or selectively handling orphan contents; this is generated-state reset, not orphan cleanup. Exact-target current-format repair remains independent, not an old-format converter.
- An explicit project-owner migration request authorizes a supported external offline workflow for the identified project and cutover, without per-rule extraordinary overrides under **Project Owner Overrides**. Resolve unclear project/service/container/workspace, source contracts, intended pinned release, complete generated-state boundary and intended input/release/service actions before acting. The agent chooses manual transformation or narrow task-specific external scripting under `/home/salva/g/ml/tmp/` autonomously. No proactive/general-purpose tooling or shipped/tracked reusable migration infrastructure. Deployment/update/reset/repair permission, source completion, plan approval or a backup alone is not migration consent; migration is never automatic fallback.
- Before generated-content inspection or transformation, stop the exact service, prevent automatic restart, positively establish no project owner/process and complete a full stopped target-project backup under workspace `tmp/`, preserved unchanged. Live, malformed, indeterminate or ambiguous ownership blocks; exact abandoned-lock handling still needs separate verification/authorization. Maintain exclusion through cutover or positively reconfirm absence before source inspection, candidate mutation and cutover. Backup existence does not establish successful completion; do not inspect generated descendants to select a partial backup. The backup is evidence, never a mutable candidate.
- Work only on a separate complete candidate or replacement workspace outside the installation and backup. Copying canonical source state and transforming that independent copy, including historical rows/documents, or rebuilding a current-format candidate is allowed. No writable aliases/hardlinks back to source or backup, in-place edits, or selective merges into retained installation roots. Cut over `.saivage/cards`, `.saivage/agents`, `.saivage/logs`, `.saivage/work` together, or the explicitly selected complete workspace; the boundary does not require creating every lazy root. Preserve configuration, credentials, identity, operator inputs, prompts/skills/instructions, source and docs unless an actual required change is within the request. Follow source canonical identities, committed references and indexed history under known source contracts; missing facts/corrupt references are blockers or limitations, never permission to invent history or adopt orphans. Opaque backup/copy grants no discovery, interpretation or promotion of noncanonical temporary, unlinked, attic or uncertain-publication contents; no generic forensic inventory/recovery facility. Preserve established empty directories or derive required layout from the intended release's actual bootstrap owners; genuinely lazy state remains lazy.
- Preserve factual/history semantics wherever representable, including known identities, ordering, attribution, content and references. Describe structural transformations accurately; new selectors/IDs, renamed paths, re-encoded rows or derived commitments are not automatically historical loss, but new structural facts must not masquerade as observed tool effects, old acceptance, producer provenance or prior runtime events. Do not fabricate missing required facts. Neither promise losslessness before evidence nor categorically deny equivalence: report byte-identical, semantically/history-faithful, structurally transformed, omitted and uncertain parts with evidence/limits. Disclose unavoidable concrete data/history loss and obtain explicit owner confirmation before effecting that loss/cutover. Unresolved required provenance or unsupported representability blocks; a migration request is not blanket loss acceptance.
- Pin the intended matching release and strictly validate the complete canonical candidate and linked/indexed history using its actual schemas and semantic consumers, never mirrored/weakened validators. Include card/record relationships, lifecycle/provenance, configured card/global sessions, conversation segments/context/tool-result contracts, provider/app-log evidence, exact referenced work, configuration/workflow/prompt closure and required established directories. No orphan scans/certification. Startup/readiness alone is insufficient; do not assume init/startup is pure validation. Offline validation calls no providers/tools and mutates neither backup nor original. Failure blocks cutover; known candidate-construction mistakes may be corrected externally, then the whole candidate revalidated without new per-rule overrides.
- With exclusion, successful preserved backup and strict validation established, perform only the authorized complete-boundary/workspace cutover to the pinned matching release, never mixed roots or binary-only downgrade. No multi-root atomicity/recovery guarantee. Stop on failure; outcome uncertainty permits no artifact inspection, retry, rollback, reconciliation or automatic continuation. Distinguish known-success effects from uncertain effects and escalate for a separately scoped next operation; never selectively restore from the backup. Start only if actually authorized, only the matching tested release, and verify separately; already explicit in-scope deployment/start actions need no ceremonial reconfirmation. Health does not prove continuation, historical fidelity or an unchanged active chain. Run/resume and unrelated operations need their own actual authorization. Keep a task-local external report under workspace `tmp/`, outside backup/generated state, covering request/scope, releases, preserved evidence, method, fidelity/structural provenance, omissions/loss confirmations, uncertainty, validation coverage/results and known actions; no generic ledger/schema or synthetic canonical migration event. Authentication and outbound confidentiality remain absolute. See the runbook's External migrations section and `saivage-format-migration` skill for operational detail.
- Saivage file persistence provides no guarantee against data loss for any persisted state after interruption or corruption. This applies to authoritative and non-reconstructible state as well as generated state; loss tolerance is not limited to deterministically reconstructible or explicitly disposable data.

## Runtime Coding Rules

- Fail fast for impossible states. If a code path should be unreachable under correct operation, throw rather than silently recovering, normalizing, or returning fallback values.
- Fail fast means detection at use. The strict operation that consumes state rejects corrupted or impossible values when it actually reads them; it does not require re-checking state ahead of use. Do not add proactive internal state validation, cleanliness assertions, or pre-use verification passes for conditions that existing consumers already reject at use time — or that cannot arise under correct operation. A pre-use verification pass is over-defensive machinery even when its failure mode is loud; deletion of the defensive path is preferred over replacing it with an assertion.
- Ordinary card/record current reads strictly validate the exact head and selected documents actually consumed, not every predecessor. Historical selection/catalog traversal strictly validates each reached document and link; missing or malformed referenced history fails at that consumption, without skipping, fallback, or promotion. Live mutation grammar is enforced from the freshly read current head. This representation-specific consumption scope neither weakens validation of consumed bytes nor certifies unconsumed history, remembers admission, or establishes check-once trust of own writes. Remaining JSONL families retain their exact owning consumption/validation rules. Only explicit work GC uses the bounded retention projection under its Storage Policy exception; it grants no general partial-validation authority.
- Follow Storage Policy’s final tool-group suffix rule in Supervisor startup/Run recovery. The only additional entry-stabilization exceptions are exact-session suffix settlement at imminent card activation, newly admitted ordinary global Analyst submission and configured-global fresh startup as specified there. Preserve startup/init read scope and strict ordinary consumption. These exceptions authorize no additional cleanliness/preflight pass, remembered admission, settlement of other sessions or certification of unconsumed state.
- No over-defensive code. Do not guard against states that cannot happen or that we do not know how to handle. If we cannot handle it, let it crash loudly.
- Keep data models and API contracts singular. When a contract changes, update producers, consumers, tests, docs, and deployment assumptions in the same change set.

## Testing Priorities

- Do not complicate production code or architecture for the sake of tests.
- Small helpers that make tests simpler are acceptable when they also keep production code clear.
- Testing is not the main priority; clean architecture and simple code are.
- E2E tests are the highest-trust tests. Unit and integration tests are useful, but do not treat them as proof that behavior is correct.
- Do not chase 100% coverage. Around 60-70% coverage is acceptable when the important user/runtime paths are covered.
- Do not write tests for trivial behavior unless they protect an important user/runtime path or a known regression.
- Prefer fewer high-value tests over broad low-value coverage that forces abstractions, mocks, adapters, or brittle seams into production code.

## Safety

- Do not print tokens, provider configs, `.saivage/auth-profiles.json`, `.saivage/saivage.yaml`, env files, or backups.
- API bearer tokens must not be placed in URLs.
- Treat `.saivage/cards/**`, `.saivage/agents/**`, `.saivage/logs/**`, `.saivage/locks/**`, and `.saivage/work/**` as live/generated runtime state unless the task targets them. Locks remain a distinct lifecycle-exclusion boundary, not a reset-owned generated root.
