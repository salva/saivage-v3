# paad-typed: typed workflows with PAAD-derived guidance

Choose this optional profile when you want the existing typed workflows with
additional pushback, scope-alignment and architecture-review guidance. On a
config-absent target, select `saivage init --profile paad-typed`; `classic-typed` is
still the default. See [profile selection](../../../../docs/guides/configuration.md#choose-a-fresh-profile)
and [prompt composition](../../../../docs/architecture/prompts.md#optional-paad-typed-guidance).

The [template](./template.ts) reuses the deeply frozen `CLASSIC_TYPED_BASE_CONFIG`
shared with `newloop`, without the default `classic-typed` Planner, Executor and
Reviewer grants for `resolve_workspace_url`. Its own complete physical prompt
tree adds prose, not new workflow gates, tool authority, a review scheduler or
a measured model-quality guarantee.

## Deliberate PAAD adaptation

The shared capability defaults use `capabilities.format_version: 3` and give
Planner self/status and immediate children/brief, Reviewer self/review\*,
Executor self/status, and global Analyst all/brief, with explicit broad reads.
A child proposes requirement changes through BLOCKED;
its parent may amend that same inactive child without weakening upstream obligations.
Root decisions reach Analyst/operator. Deliberate custom grants may allow other
scopes, including self bootstrap drafts. Adopting the current release with
existing YAML or external Analyst launch settings requires
[capability input adoption](../../../../docs/runbook/state-adoption.md#current-agent-capability-input-cutover).
The earlier workflow7/accepted-record6/conversation13 boundaries, which left
record-head3 unchanged, are documented in the
[historical adoption notes](../../../../docs/runbook/state-adoption.md#historical-adoption-notes).
For the separate, current conversation format 15 requirement, see
[current conversation adoption](../../../../docs/runbook/state-adoption.md#current-conversation-cutover).

Prior art: Curtis "Ovid" Poe's **PAAD — Pushback, Alignment, Architecture,
Discipline**, pinned to
[`0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b`](https://github.com/Ovid/paad/tree/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b).
Sources are its [README](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/README.md),
[pushback skill](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/plugins/paad/skills/pushback/SKILL.md),
[alignment skill](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/plugins/paad/skills/alignment/SKILL.md)
and [MIT license](https://github.com/Ovid/paad/blob/0d97d5f0da8b7982ecb86a3ee66f83cac2bda76b/LICENSE).
The local anti-degradation emphasis adapts Discipline; “Degradation” is not the
official expansion. No upstream endorsement is implied.

## What changes—and what does not

The deliberate PAAD adaptation introduced guidance in these prompt hosts; this
list is not an exhaustive comparison with the current default:

- `agents/_shared/planner.md`: evidence-grounded brief pushback and bidirectional
  scope alignment before delegation, within existing requirement authority.
- `agents/_shared/executor.md`: resolve task-defining uncertainty before
  implementation, return unavailable required decisions through existing node
  outcomes, and keep validation, interfaces, callers and docs coherent.
- `agents/_shared/reviewer.md`: independent source-grounded alignment findings,
  distinguished from suggestions, including supported no-finding acceptance.
- `process/architecture/architecture-component-review.md`: bounded component
  fit, contracts, complexity and maintenance lens.
- `process/architecture/architecture-system-review.md`: complementary integration,
  intent and operational/persistence lens preserving immutable component evidence.

Existing typed workflows, records, tools, outcomes, independent review and ordinary
repair remain authoritative. Upstream mandatory TDD rewriting, specialist fan-out,
human choices at every critique, reports/counters and branch procedures are not
adopted. There is no new review scheduler, validator pass or BLOCKED reason.

## License notice travels with the prompt

The **full upstream MIT copyright, permission and warranty notice** is carried in
the clearly delimited non-procedural attribution section of
[`prompts/agents/_shared/planner.md`](./prompts/agents/_shared/planner.md), so the
ordinary source/package/init prompt closure retains it. That notice covers the
upstream material; it does not relicense Saivage or replace its GPL license.

## Existing installations

Existing-config init preserves YAML, prompt tree and marker; it never switches or
upgrades a profile. Follow [loaded instruction adoption](../../../../docs/architecture/prompts.md#loaded-configuration-and-installed-adoption)
and [state-adoption decisions](../../../../docs/runbook/state-adoption.md#selected-configuration-and-prompts)
for separately authorized stopped reconciliation, preserving custom guidance and
independently resolving retained identity/format compatibility. Editing this
README changes neither installed prompts nor runtime feeding and authorizes no
live action. The [prompt-authoring workflow](../../../../.opencode/skills/saivage-prompt-authoring/SKILL.md)
applies to changes in the actual prompt tree.
