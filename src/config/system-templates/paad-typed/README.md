# paad-typed: typed workflows with PAAD-derived guidance

Choose `paad-typed` when you want the team to question a proposed solution,
check that the work addresses the need and examine architecture at two
different scales. The typed workflow stays the same.

## Deliberate PAAD adaptation

The original adaptation has five parts under `prompts/`. These are the
places to trace the method, not a complete diff against today's default.

1. `agents/_shared/planner.md` compares the brief with evidence before
   delegation. What need is missing from the plan? What planned work lacks
   a corresponding need?
2. `agents/_shared/executor.md` distinguishes uncertainty the Executor can
   resolve from a missing decision for another owner. Validation, interfaces,
   callers and documentation all matter to a coherent change.
3. `agents/_shared/reviewer.md` asks for independent findings grounded in
   the source. A suggestion isn't a defect; evidence can support acceptance
   without findings.
4. `process/architecture/architecture-component-review.md` examines a
   component's fit, contracts, complexity and maintenance costs.
5. `process/architecture/architecture-system-review.md` examines integration,
   intent, operation and persistence, citing the immutable component review.

The first three are reusable roles. The last two are tasks for particular
nodes. See [prompt composition](../../../../docs/architecture/prompts.md#optional-paad-typed-guidance).

## What changes—and what does not

The [template](./template.ts) selects its own prompt tree and shares the
frozen `CLASSIC_TYPED_BASE_CONFIG` with `newloop`. Unlike the default
`classic-typed`, it doesn't give Planner, Executor and Reviewer
`resolve_workspace_url`, and project review gets the detailed descendant
inventory rather than an on-demand cue. Native Git is off.

The Planner can amend an inactive immediate child's brief after a BLOCKED
proposal, not waive upstream obligations. Root decisions go to the Analyst
and operator. The [tool grants](../../../../docs/reference/configuration.md#direct-object-capabilities)
and workflow still control what each participant can do.

The adaptation adds no scheduler, validator, outcome or review gate. It
doesn't import mandatory TDD rewriting, specialist teams, human decisions
on every critique, reports, counters or branch procedures.

## Attribution

Prior art: Curtis "Ovid" Poe's **PAAD — Pushback, Alignment, Architecture,
Discipline**, pinned to
[`0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b`](https://github.com/Ovid/paad/tree/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b).
Sources are its [README](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/README.md),
[pushback skill](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/plugins/paad/skills/pushback/SKILL.md),
[alignment skill](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/plugins/paad/skills/alignment/SKILL.md)
and [MIT license](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/LICENSE).
The local anti-degradation emphasis adapts Discipline; “Degradation” is not the
official expansion. No upstream endorsement is implied.

## License notice travels with the prompt

The **full upstream MIT copyright, permission and warranty notice** is carried in
the clearly delimited non-procedural attribution section of
[`prompts/agents/_shared/planner.md`](./prompts/agents/_shared/planner.md), so the
ordinary source/package/init prompt closure retains it. That notice covers the
upstream material; it does not relicense Saivage or replace its GPL license.

## Fresh selection

Use `saivage init --profile paad-typed` on a fresh target.
Compare [profile choices](../../../../docs/guides/configuration.md#choose-a-fresh-profile)
before initialization.

## Existing installations

Existing-config init preserves YAML, prompt tree and marker; it never switches or
upgrades a profile. Follow [loaded instruction adoption](../../../../docs/architecture/prompts.md#loaded-configuration-and-installed-adoption)
and [state-adoption decisions](../../../../docs/runbook/state-adoption.md#selected-configuration-and-prompts)
for separately authorized stopped reconciliation, preserving custom guidance and
independently resolving retained identity/format compatibility.
Check [capability inputs](../../../../docs/runbook/state-adoption.md#current-agent-capability-input-cutover)
for existing YAML and external Analyst launch settings.
The [prompt-authoring workflow](../../../../.opencode/skills/saivage-prompt-authoring/SKILL.md)
applies to changes in the actual prompt tree.
